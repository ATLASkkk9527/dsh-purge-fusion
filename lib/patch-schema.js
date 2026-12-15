/** Structural checks for the patch table. No host access, no execution. */
export function validatePatches(patches) {
  const errors = [];
  const ids = new Set();
  for (const [index, patch] of (patches || []).entries()) {
    const at = patch?.id ?? `#${index + 1}`;
    if (!Number.isInteger(patch?.id) || patch.id <= 0) errors.push(`${at}: id 必须是正整数`);
    else if (ids.has(patch.id)) errors.push(`${at}: id 重复`);
    else ids.add(patch.id);
    if (typeof patch?.name !== "string" || !patch.name.trim()) errors.push(`${at}: name 为空`);
    if (typeof patch?.layer !== "string" || !patch.layer.trim()) errors.push(`${at}: layer 为空`);
    for (const key of ["replacements", "regexReplacements", "legacyReplacements"]) {
      if (key in (patch || {}) && !Array.isArray(patch[key])) errors.push(`${at}: ${key} 必须是数组`);
    }
    if (patch?.skipIfMarked && (!Array.isArray(patch.markers) || patch.markers.length === 0) && (!Array.isArray(patch.markersAny) || patch.markersAny.length === 0)) {
      errors.push(`${at}: skipIfMarked 需要 markers`);
    }
  }
  return errors;
}
