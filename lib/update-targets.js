// Disk evidence is per profile; the running copy cannot stand in for all installs.
import fs from 'node:fs';
import path from 'node:path';
import { versionIsNewer } from './update-state.js';
import { isPurgePackage } from './package-names.js';
export function profileVersions(sites, targetVersion) {
  return sites.map(site => {
    let version = '', error = '';
    try {
      const pkg = JSON.parse(fs.readFileSync(path.join(site.dir, 'package.json'), 'utf8'));
      // 融合版与两代祖先是同一个家族：只校验是不是本插件，不锁死某个名字。
      if (!isPurgePackage(pkg.name) || !pkg.version) throw Error('安装包标识或版本缺失');
      version = String(pkg.version);
    } catch (e) { error = e.message; }
    return { ...site, version, error, needsUpdate: !version || versionIsNewer(targetVersion, version) };
  });
}
export function summarizeProfileUpdates(targets, fallbackHasUpdate = false) {
  const pending = targets.filter(t => t.needsUpdate);
  return {
    targets,
    hasUpdate: targets.length ? pending.length > 0 : fallbackHasUpdate,
    // Bypass only the pending-restart guard for repair of a split installation.
    retryIncomplete: pending.length > 0 && targets.some(t => !t.needsUpdate),
  };
}
