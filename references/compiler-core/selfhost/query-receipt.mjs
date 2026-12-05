import {execFileSync, spawnSync} from 'node:child_process';
import {readFile} from 'node:fs/promises';
import {isDeepStrictEqual} from 'node:util';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {compose} from '../../../packages/pac-appgen/compose.mjs';
import {compileQueryArtifacts} from '../../../packages/pac-compiler/query-artifacts.mjs';
import {boundedFile, compilerFingerprint, digest, exact, json} from '../../../packages/pac-toolchain/common.mjs';

const repo = fileURLToPath(new URL('../../../', import.meta.url));
const root = 'references/jellyfin/app.pac.json';
const suite = 'tests/query-emission-cutover.test.mjs';
const runner = 'references/compiler-core/selfhost/query-receipt.mjs';
const files = [
  'packages/pac-compiler/query-fixtures/catalog.profile.json',
  'packages/pac-compiler/query-fixtures/crm.profile.json',
  'references/compiler-core/query-emission/legacy-emitter.txt',
  'references/compiler-core/query-emission/regenerate.mjs',
  'references/pac-studio/compiler-lock.json'
];
const schema = 'pac.query-qualification/v1';
const expected = {tests:3, pass:3, fail:0, cancelled:0, skipped:0, todo:0};
const childEnv = {PATH:process.env.PATH ?? '/usr/bin:/bin', LANG:'C', TZ:'UTC'};
const commandOptions = {cwd:repo, env:childEnv, encoding:'utf8', timeout:15000, maxBuffer:512*1024};
const fileHash = async path => digest((await boundedFile(repo,path)).data);
const readContract = path => compose(repo+path);

export async function collectQueryEvidence() {
  const revision = execFileSync('git',['rev-parse','HEAD'],commandOptions).trim();
  if (!/^[0-9a-f]{40}$/.test(revision)) throw Error('REVISION_INVALID');
  const contract = await readContract(root);
  if (!contract.queryProfiles?.length) throw Error('QUERY_PROFILE_MISSING');
  const artifacts = contract.queryProfiles.map(({path,source}) => ({
    path, outputs: Object.entries(compileQueryArtifacts(source).artifacts).map(([name,bytes]) => [name,digest(bytes)])
  }));
  const additionalContracts = await Promise.all(['references/pac-studio/app.pac.json','references/eshopondapr/realtime/app.pac.json']
    .map(async path => [path,(await readContract(path)).provenance]));
  const fixtures = await Promise.all(files.map(async path => [path,await fileHash(path)]));
  return {
    revision,
    buildSha256:digest(json(await compilerFingerprint(repo))),
    contract:contract.provenance,
    fixtureSha256:digest(json({fixtures,additionalContracts})),
    artifactSha256:digest(json(artifacts)),
    suiteSha256:await fileHash(suite),
    runnerSha256:await fileHash(runner),
    nodeSha256:digest(await readFile(process.execPath)),
    nodeVersion:process.version
  };
}

// This only checks binding and completeness. Provenance comes from the local
// runner below, not from a caller-provided or externally stored JSON document.
export function checkQueryReceipt(receipt, observed) {
  if (!exact(receipt,['schema','target','result']) || receipt.schema!==schema ||
      !isDeepStrictEqual(receipt.target,observed)) return 'EVIDENCE_MISMATCH';
  const {result}=receipt;
  if (!exact(result,['tests','passed','failed','cancelled','skipped','todo','logSha256']) ||
      result.tests!==expected.tests || result.passed!==expected.pass || result.failed!==0 ||
      result.cancelled!==0 || result.skipped!==0 || result.todo!==0 ||
      typeof result.logSha256!=='string' || !/^[0-9a-f]{64}$/.test(result.logSha256)) return 'SUITE_INCOMPLETE';
  return 'PASS';
}

export async function runQueryQualification() {
  const target=await collectQueryEvidence();
  const run=spawnSync(process.execPath,['--test','--test-reporter=tap',suite],commandOptions);
  if (run.error || run.status!==0 || run.signal || run.stderr) throw Error('QUERY_SUITE_FAILED');
  const counts={};
  for(const [key,count] of Object.entries(expected)){
    const matches=[...run.stdout.matchAll(new RegExp('^# '+key+' (\\d+)$','gm'))];
    if(matches.length!==1 || Number(matches[0][1])!==count) throw Error('SUITE_INCOMPLETE');
    counts[key]=count;
  }
  const receipt={schema,target,result:{tests:counts.tests,passed:counts.pass,failed:counts.fail,
    cancelled:counts.cancelled,skipped:counts.skipped,todo:counts.todo,logSha256:digest(run.stdout)}};
  const status=checkQueryReceipt(receipt,await collectQueryEvidence());
  if(status!=='PASS') throw Error(status);
  return receipt;
}

if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href){
  if(process.argv.length!==2) throw Error('No external receipts or arguments are accepted');
  console.log(json(await runQueryQualification()).trimEnd());
}
