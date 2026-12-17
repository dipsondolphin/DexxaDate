import assert from 'node:assert/strict';
import {readFile,stat} from 'node:fs/promises';
import {dirname,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
const root=resolve(dirname(fileURLToPath(import.meta.url)),'..');
const documents=['CLAUDE.md','README.md','docs/PROJECT-HANDOFF.md','docs/TESTING-AND-VERIFICATION.md','docs/requirements/PRODUCT-BRIEF.md','docs/requirements/AMENDMENTS.md','docs/evidence/2026-12-06/README.md'];
let links=0;
for(const name of documents){
 const filename=resolve(root,name),text=await readFile(filename,'utf8');
 for(const match of text.matchAll(/\[[^\]]*\]\(([^)]+)\)/g)){
  let target=match[1].replace(/^<|>$/g,'').split('#')[0];
  if(!target||/^[a-z][a-z0-9+.-]*:/i.test(target)||target.startsWith('/'))continue;
  target=decodeURIComponent(target);
  assert((await stat(resolve(dirname(filename),target))).isFile(),name+': missing local link target');links++;
 }
}
const evidence=resolve(root,'docs/evidence/2026-12-06');
const summary=JSON.parse(await readFile(resolve(evidence,'summary.json'),'utf8'));
const auth=JSON.parse(await readFile(resolve(evidence,'authenticated-lan.json'),'utf8'));
const preview=JSON.parse(await readFile(resolve(evidence,'preview-deployment.json'),'utf8'));
assert.equal(summary.date,'2026-12-06');assert.equal(summary.publicLaunchReady,false);assert.equal(summary.coreBatchExit,2);
assert.equal(auth.results.length,summary.authenticatedLanChecks);assert(auth.results.every(value=>value.passed));assert.equal(auth.pending.length,0);
assert.equal(preview.status,'passed');assert.equal(preview.https.passed,summary.previewLanChecks);assert.equal(preview.encryptedRestore,true);
assert((await readFile(resolve(root,'docs/requirements/PHASED-PAYMENTS-AND-VERIFICATION.txt'),'utf8')).includes('Phase 11:'));
for(const path of ['platform/prisma/schema.prisma','platform/Dockerfile','web-next/Dockerfile','mobile/App.tsx','mobile/android/app/src/main/AndroidManifest.xml','compose.platform-test.yaml','.github/workflows/verify.yml','scripts/check-lan-auth.mjs','ops/platform/package-preview.py'])assert((await stat(resolve(root,path))).isFile(),path+' missing');
console.log(`PASS: ${documents.length} handoff documents, ${links} local links, required source paths and dated evidence consistency.`);
