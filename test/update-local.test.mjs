import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import {
  listLocalReleases,
  parseLocalSums,
  existingLocalFeedDir,
} from "../lib/update-local.js";
import { withUpdateEnvironment } from "../lib/update-http.js";
import { PACKAGE, REPOSITORY, prepareRelease, releasedVersions } from "../lib/community.js";
import { listForkReleases, checkUpdate, localVersion } from "../lib/update.js";
import { updateEnv } from "../lib/update-policy.js";

const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
const tar = process.platform === "win32"
  ? path.join(process.env.SystemRoot || "C:\\Windows", "System32", "tar.exe")
  : "tar";
function tempRoot(prefix = "purge-local-feed-") {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}
function makeArchive(feedDir, version) {
  const stage = fs.mkdtempSync(path.join(os.tmpdir(), "purge-local-pkg-"));
  const pkgDir = path.join(stage, "package");
  fs.mkdirSync(pkgDir, { recursive: true });
  fs.writeFileSync(
    path.join(pkgDir, "package.json"),
    JSON.stringify({
      name: PACKAGE,
      version,
      type: "module",
      repository: { type: "git", url: `git+https://github.com/${REPOSITORY}.git` },
    }) + "\n",
  );
  const name = `${PACKAGE}-${version}.tgz`;
  const archive = path.join(feedDir, name);
  execFileSync(tar, ["-czf", archive, "-C", stage, "package"]);
  fs.rmSync(stage, { recursive: true, force: true });
  return { name, archive, digest: sha256(fs.readFileSync(archive)) };
}
function makeFeed(root, version = "1.2.3") {
  const feed = path.join(root, "releases");
  fs.mkdirSync(feed, { recursive: true });
  const archive = makeArchive(feed, version);
  fs.writeFileSync(
    path.join(feed, "SHA256SUMS.txt"),
    `${archive.digest}  ${archive.name}\n`,
  );
  return { feed, ...archive };
}

test("local release feed lists only real tgz entries with a SHA256SUM", () => {
  const root = tempRoot();
  try {
    const { feed, name, digest } = makeFeed(root);
    fs.writeFileSync(path.join(feed, `${PACKAGE}-9.9.9.tgz`), "not paired with a checksum");
    fs.writeFileSync(path.join(feed, "notes.txt"), "ignored");
    const sums = parseLocalSums(`${digest}  ${name}\n# comment\nbad\n`);
    assert.equal(sums.get(name), digest);
    const rows = listLocalReleases(feed);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].ref, "v1.2.3");
    assert.equal(rows[0].version, "1.2.3");
    assert.equal(rows[0].source, "local");
    assert.equal(rows[0].local, true);
    assert.equal(rows[0].asset, path.join(feed, name));
    assert.equal(existingLocalFeedDir(path.join(root, "home")), "");
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("local release feed fails visibly without checksums and rejects tampered bytes", async () => {
  const root = tempRoot();
  try {
    const feed = path.join(root, "releases");
    fs.mkdirSync(feed, { recursive: true });
    makeArchive(feed, "1.2.3");
    assert.throws(() => listLocalReleases(feed), /缺少 SHA256SUMS\.txt/);
    fs.rmSync(feed, { recursive: true, force: true });
    const good = makeFeed(root);
    const [row] = listLocalReleases(good.feed);
    const backup = fs.readFileSync(good.archive);
    fs.appendFileSync(good.archive, "tampered");
    await withUpdateEnvironment({ PURGE_LOCAL_FEED: good.feed }, async () => {
      await assert.rejects(
        prepareRelease({ base: path.join(root, "cache") }, row),
        /SHA256 校验失败/,
      );
      fs.writeFileSync(good.archive, backup);
      const prepared = await prepareRelease({ base: path.join(root, "cache") }, row);
      assert.deepEqual(fs.readFileSync(prepared), backup);
    });
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("updateEnv exposes only an existing implicit local feed and preserves an override", () => {
  const root = tempRoot("purge-local-home-");
  try {
    assert.deepEqual(updateEnv(root, {}, {}), {});
    const feed = path.join(root, "dsh-purge", "releases");
    fs.mkdirSync(feed, { recursive: true });
    assert.deepEqual(updateEnv(root, {}, {}), { PURGE_LOCAL_FEED: feed });
    assert.deepEqual(updateEnv(root, {}, { PURGE_LOCAL_FEED: "D:\\override" }), {
      PURGE_LOCAL_FEED: "D:\\override",
    });
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("a local feed satisfies update discovery even when the GitHub source is configured", async () => {
  const root = tempRoot("purge-local-check-");
  const previousDshHome = process.env.DSH_HOME;
  try {
    const home = path.join(root, "home");
    fs.mkdirSync(home, { recursive: true });
    process.env.DSH_HOME = home;
    const { feed } = makeFeed(root, "99.0.0");
    await withUpdateEnvironment({ PURGE_LOCAL_FEED: feed }, async () => {
      const listed = await listForkReleases({ fresh: true });
      assert.equal(listed.source, "local");
      assert.equal(listed.localFeed, true);
      assert.equal(listed.rows[0].version, "99.0.0");
      const versions = await releasedVersions();
      assert.equal(versions[0].source, "local");
      const result = await checkUpdate({ installSites: () => [] });
      assert.equal(result.ok, true);
      assert.equal(result.localFeed, true);
      assert.equal(result.remoteVersion, "99.0.0");
      assert.equal(result.hasUpdate, true);
      assert.deepEqual(result.warnings, []);
      assert.equal(result.configured, undefined);
      assert(localVersion());
    });
    await withUpdateEnvironment({}, async () => {
      // GitHub source is now configured (hkcitizens9527/dsh-purge-fusion), so
      // without a local feed update discovery must go to the GitHub source
      // instead of short-circuiting with the "unconfigured" message.
      const result = await checkUpdate();
      assert.notEqual(result.configured, false);
      assert.ok(result.localFeed !== true, "no local feed is active in this branch");
    });
  } finally {
    if (previousDshHome === undefined) delete process.env.DSH_HOME;
    else process.env.DSH_HOME = previousDshHome;
    fs.rmSync(root, { recursive: true, force: true });
  }
});
