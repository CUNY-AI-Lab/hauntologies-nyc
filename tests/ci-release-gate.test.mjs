import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, existsSync, mkdirSync, readFileSync, copyFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';

const sha = 'a'.repeat(40);
const uploadedId = '22222222-2222-4222-8222-222222222222';
const assets=['app.js','inventory.js','contributions.js','place-history.js','account.js','account-state.js','record-editor.js','edits.js','map-plot.js','contribution-preview.js','style.css','contribution-form.css','registration-policy.js'];
const releaseScript = path.resolve('scripts/ci-release.sh');
const checkScript = path.resolve('scripts/check-code-only-release.mjs');
const expectedConfig = () => ({
  name:'hauntologies-nyc', account_id:'452c33847cf5cb1e46f391fca32fd1b5', main:'demo-worker.mjs', no_bundle:true,
  workers_dev:true, preview_urls:false, build:{watch_dir:'./src'}, migrations:[],
  topLevelName:'hauntologies-nyc',compatibility_date:'2026-05-15',compatibility_flags:['nodejs_compat'],
  dev:{ip:'localhost',local_protocol:'http',upstream_protocol:'http',enable_containers:true,generate_types:false},
  legacy_env:true,jsx_factory:'React.createElement',jsx_fragment:'React.Fragment',
  rules:[{type:'ESModule',globs:['**/*.js','**/*.mjs']}],observability:{enabled:true},define:{},
  vars:{CAIL_ENABLED:'false',MAP_ACCOUNTS_ENABLED:'true',REGISTRATION_ELIGIBILITY_ENABLED:'true',CONTRIBUTIONS_OPEN_REVIEW:'true'},
  d1_databases:[{binding:'DB',database_name:'hauntologies-nyc',database_id:'df7f1e92-e339-4e25-ac30-989dd68d8dfc'}],
  services:[{binding:'ACCOUNT_MAIL',service:'cail-tools-admission',entrypoint:'AdmissionHauntologiesAccountMail',props:{app:'hauntologies-nyc',origin:'https://hauntologies-nyc.ailab-452.workers.dev'}}],
  assets:{directory:'../client',run_worker_first:['/api','/api/*','/auth','/auth/*','/data/source-inventory.json']},
});
const fake = String.raw`#!/usr/bin/env node
const fs = require('fs'), path = require('path');
const name = path.basename(process.argv[1]), args = process.argv.slice(2), sha = process.env.EXPECTED_MAIN_SHA;
const state = process.env.CI_MOCK_STATE;
const beforeId = '11111111-1111-4111-8111-111111111111';
const uploadedId = process.env.CI_MOCK_UPLOAD_ID;
const otherId = '33333333-3333-4333-8333-333333333333';
fs.appendFileSync(process.env.CI_MOCK_LOG, name+' '+args.join(' ')+'\n');
if (name === 'gh') {
  const file=process.env.CI_MOCK_GH_COUNT, count=(fs.existsSync(file)?Number(fs.readFileSync(file,'utf8')):0)+1;
  fs.writeFileSync(file,String(count));
  const afterUpload = fs.existsSync(state + '.uploaded');
  const changedDuringUpload = afterUpload && process.env.CI_MOCK_MAIN_CHANGED_AFTER_UPLOAD;
  const changedAfterActivation = fs.existsSync(state) && process.env.CI_MOCK_MAIN_CHANGED_AFTER_ACTIVATION;
  console.log(changedDuringUpload || changedAfterActivation || process.env.CI_MOCK_MAIN_CHANGED || (process.env.CI_MOCK_MAIN_CHANGES_ON_CALL && count>=Number(process.env.CI_MOCK_MAIN_CHANGES_ON_CALL)) ? 'b'.repeat(40) : sha);
}
else if (name === 'git') {
  if (args[0] === 'rev-parse') {
    if(args[1]==='--verify' && process.env.CI_MOCK_UNKNOWN_TAG)process.exit(1);
    console.log(args[1] === 'HEAD' ? (process.env.CI_MOCK_WRONG_CHECKOUT ? 'b'.repeat(40) : sha) : '1234567');
  }
  if (args[0] === 'diff' && args.includes('drizzle') && process.env.CI_MOCK_MIGRATION_DIFF) process.exit(1);
  if (args[0] === 'diff' && args.includes(':(exclude)public/inventory.js') && process.env.CI_MOCK_DIFF_REPO) {
    const result = require('node:child_process').spawnSync('git', ['diff','--quiet',...args.slice(args.indexOf('--'))], {
      cwd: process.env.CI_MOCK_DIFF_REPO,
      env: { ...process.env, PATH: process.env.CI_MOCK_ORIGINAL_PATH },
    });
    process.exit(result.status ?? 2);
  }
  if (args[0] === 'diff' && !args.includes('drizzle') && process.env.CI_MOCK_DIRTY_SOURCE) process.exit(1);
} else if (name === 'sleep') process.exit(0);
else if (name === 'curl') {
  const url = args.find(x => x.startsWith('https://')) || '', output = args.indexOf('-o');
  if (url === 'https://api.cloudflare.com/client/v4/accounts/452c33847cf5cb1e46f391fca32fd1b5/workers/scripts/hauntologies-nyc/subdomain') {
    const data = JSON.stringify({success:true, result:{enabled:!process.env.CI_MOCK_DISABLED_SUBDOMAIN, previews_enabled:!!process.env.CI_MOCK_PREVIEW_ROUTES}});
    if (output >= 0) fs.writeFileSync(args[output + 1], data);
    else process.stdout.write(data);
  } else if (url.endsWith('/api/access-status')) console.log(JSON.stringify({enabled:true,account_mode:'map',dashboard_enabled:false}));
  else if (url.endsWith('/api/contributor-roster')) { fs.writeFileSync(args[output+1], '{}'); process.stdout.write(process.env.CI_MOCK_ROSTER_OPEN?'200':'401'); }
  else if (url.endsWith('/')) { if(process.env.CI_MOCK_HTML_CHANGED)fs.writeFileSync(args[output+1],'wrong');else fs.copyFileSync(path.join('web','index.html'),args[output+1]); }
  else {
    const asset = path.basename(url);
    let stale = false;
    if (asset === 'inventory.js' && (process.env.CI_MOCK_STALE_INVENTORY_READS || process.env.CI_MOCK_FAILED_INVENTORY_READS)) {
      const counter = state + '.inventory-reads';
      const read = fs.existsSync(counter) ? Number(fs.readFileSync(counter, 'utf8')) + 1 : 1;
      fs.writeFileSync(counter, String(read));
      if (read <= Number(process.env.CI_MOCK_FAILED_INVENTORY_READS)) {
        // A failed transfer may leave a file, even one that compares equal.
        fs.copyFileSync(path.join('dist','client',asset), args[output+1]);
        process.exit(28);
      }
      stale = read <= Number(process.env.CI_MOCK_STALE_INVENTORY_READS);
    }
    if (stale || process.env.CI_MOCK_ASSET_CHANGED || process.env.CI_MOCK_BAD_ASSET === asset) fs.writeFileSync(args[output+1], 'wrong');
    else fs.copyFileSync(path.join('dist','client',asset), args[output+1]);
  }
} else if (name === 'wrangler') {
  if (args[0] === 'versions' && args[1] === 'upload') {
    fs.writeFileSync(state + '.uploaded', uploadedId);
    const receipt = {type:'version-upload', version:1, worker_name:'hauntologies-nyc', version_id:uploadedId};
    const output = process.env.WRANGLER_OUTPUT_FILE_PATH;
    if (!args.includes('--keep-vars') || args[args.indexOf('--tag') + 1] !== sha || !output) process.exit(91);
    if (process.env.CI_MOCK_UPLOAD_ERROR) process.exit(1);
    switch(process.env.CI_MOCK_RECEIPT) {
      case 'missing': break;
      case 'invalid-json': fs.writeFileSync(output, '{bad'); break;
      case 'duplicate': fs.writeFileSync(output, [receipt,receipt].map(x => JSON.stringify(x)).join('\n')+'\n'); break;
      case 'wrong-worker': fs.writeFileSync(output, JSON.stringify({...receipt,worker_name:'another-worker'})+'\n'); break;
      case 'wrong-id': fs.writeFileSync(output, JSON.stringify({...receipt,version_id:'bogus'})+'\n'); break;
      default: fs.writeFileSync(output, JSON.stringify(receipt)+'\n');
    }
  } else if (args[0] === 'versions' && args[1] === 'deploy') {
    if (args[2] !== uploadedId+'@100' || !args.includes('--yes') || !args.includes('--config') || !fs.existsSync(state + '.uploaded')) process.exit(91);
    const config = JSON.parse(fs.readFileSync(args[args.indexOf('--config')+1], 'utf8'));
    if (config.name !== 'hauntologies-nyc' || config.account_id !== '452c33847cf5cb1e46f391fca32fd1b5' || Object.keys(config).length !== 2) process.exit(91);
    fs.writeFileSync(state, uploadedId);
    if (process.env.CI_MOCK_DEPLOY_ERROR) process.exit(1);
  } else if (args[0] === 'deployments' && args[1] === 'status') {
    const changed = process.env.CI_MOCK_DEPLOYMENT_MOVED && fs.existsSync(state + '.read');
    const movedDuringUpload = process.env.CI_MOCK_DEPLOYMENT_MOVED_AFTER_UPLOAD && fs.existsSync(state + '.uploaded');
    fs.writeFileSync(state + '.read', '');
    let versionId = changed || movedDuringUpload ? otherId : beforeId;
    if (fs.existsSync(state)) versionId = process.env.CI_MOCK_STALE_SAME_TAG ? otherId : uploadedId;
    console.log(JSON.stringify({versions:[{version_id:versionId,percentage:100}]}));
  } else if (args[0] === 'versions' && args[1] === 'view') {
    if (![beforeId,uploadedId,otherId].includes(args[2])) process.exit(91);
    const isCandidate = args[2] === uploadedId;
    if (isCandidate && !fs.existsSync(state + '.uploaded')) process.exit(91);
    const after = isCandidate && fs.existsSync(state);
    if (isCandidate && !after && process.env.CI_MOCK_DELAYED_VERSION_LOOKUP && !fs.existsSync(state + '.lookup-failed')) {
      fs.writeFileSync(state + '.lookup-failed', '');
      console.error('Worker version could not be found.');
      process.exit(1);
    }
    const vars={CAIL_ENABLED:'false',MAP_ACCOUNTS_ENABLED:'true',REGISTRATION_ELIGIBILITY_ENABLED:'true',CONTRIBUTIONS_OPEN_REVIEW:'true'};
    if((after && process.env.CI_MOCK_CHANGED_VAR) || (isCandidate && process.env.CI_MOCK_BAD_CANDIDATE_VAR))vars.MAP_ACCOUNTS_ENABLED='false';
    if(process.env.CI_MOCK_UNKNOWN_VARIABLE)vars.SURPRISE='unreviewed';
    const bindings=[{type:'d1',name:'DB',database_id:process.env.CI_MOCK_WRONG_DB?'wrong':'df7f1e92-e339-4e25-ac30-989dd68d8dfc'},
      {type:'service',name:'ACCOUNT_MAIL',service:'cail-tools-admission',entrypoint:'AdmissionHauntologiesAccountMail',environment:'production'},
      ...['CONTRIBUTIONS_ADMIN_IDS','CONTRIBUTIONS_REVIEWER_IDS','MAP_AUTH_SECRET','REGISTRATION_GUEST_CODE'].map(name=>({type:'secret_text',name})),
      ...Object.entries(vars).map(([name,text])=>({type:'plain_text',name,text}))];
    if((after && process.env.CI_MOCK_REMOVED_SECRET) || (isCandidate && process.env.CI_MOCK_CANDIDATE_REMOVED_SECRET))bindings.splice(bindings.findIndex(x=>x.name==='MAP_AUTH_SECRET'),1);
    if(process.env.CI_MOCK_UNKNOWN_SECRET)bindings.push({type:'secret_text',name:'SURPRISE_SECRET'});
    if(process.env.CI_MOCK_UNKNOWN_BINDING)bindings.push({type:'kv_namespace',name:'SURPRISE',namespace_id:'other'});
    let tag = args[2] === beforeId && !process.env.CI_MOCK_ALREADY_SERVING ? '1234567' : sha;
    if ((after && process.env.CI_MOCK_WRONG_TAG) || (isCandidate && process.env.CI_MOCK_BAD_CANDIDATE_TAG)) tag = '1234567';
    console.log(JSON.stringify({id:args[2],annotations:{'workers/tag':tag},resources:{bindings}}));
  } else process.exit(91); // A D1 call is never part of this release.
} else process.exit(2);
`;
function fixture() {
  const dir = mkdtempSync(path.join(tmpdir(), 'haunt-release-code-only-'));
  for(const p of ['bin','node_modules/.bin','dist/client','dist/server','scripts','web']) mkdirSync(path.join(dir,p),{recursive:true});
  for(const name of ['gh','git','curl','sleep']) writeFileSync(path.join(dir,'bin',name),fake,{mode:0o755});
  writeFileSync(path.join(dir,'node_modules/.bin/wrangler'),fake,{mode:0o755});
  copyFileSync(checkScript,path.join(dir,'scripts/check-code-only-release.mjs'));
  for(const asset of assets) writeFileSync(path.join(dir,'dist/client',asset),asset);
  writeFileSync(path.join(dir,'web/index.html'),'Synthetic map HTML');
  const config=path.join(dir,'dist/server/wrangler.live.json');writeFileSync(config,JSON.stringify(expectedConfig()));
  const state=path.join(dir,'deployed'),summary=path.join(dir,'summary'),log=path.join(dir,'calls');
  const env={...process.env,PATH:`${path.join(dir,'bin')}:${process.env.PATH}`,GITHUB_REF:'refs/heads/main',GITHUB_SHA:sha,EXPECTED_MAIN_SHA:sha,GH_TOKEN:'synthetic',CLOUDFLARE_API_TOKEN:'synthetic-token',RUNNER_TEMP:dir,GITHUB_STEP_SUMMARY:summary,CI_MOCK_STATE:state,CI_MOCK_UPLOAD_ID:uploadedId,CI_MOCK_LOG:log,CI_MOCK_GH_COUNT:path.join(dir,'gh-count')};
  return {dir,config,state,summary,log,run:overrides=>spawnSync('bash',[releaseScript],{cwd:dir,encoding:'utf8',env:{...env,...overrides}}),cleanup:()=>rmSync(dir,{recursive:true,force:true})};
}

test('wrong revision or missing credential stops before any service call',()=>{
  const f=fixture();try{
    for(const [env,pattern] of [[{CLOUDFLARE_API_TOKEN:''},/No CI deployment credential/],[{EXPECTED_MAIN_SHA:'b'.repeat(40)},/workflow revision differs/],[{GITHUB_REF:'refs/heads/other'},/Release must run from main/]]){
      const r=f.run(env);assert.notEqual(r.status,0);assert.match(r.stderr,pattern);
    }
    assert.equal(existsSync(f.log),false);
  }finally{f.cleanup();}
});

test('code-only release checks versions, bindings, variables and assets without D1 calls',()=>{
  const f=fixture();try{
    const r=f.run({});assert.equal(r.status,0,r.stderr);
    const calls=readFileSync(f.log,'utf8'),summary=readFileSync(f.summary,'utf8');
    assert.match(calls,/git diff --quiet .* -- drizzle :\(glob\)\*\*\/migrations\/\*\*/);
    const operations = calls.split('\n');
    const upload = operations.findIndex(line => line.startsWith('wrangler versions upload '));
    const review = operations.findIndex(line => line.startsWith('wrangler versions view '+uploadedId+' '));
    const activate = operations.findIndex(line => line.startsWith('wrangler versions deploy '+uploadedId+'@100 '));
    assert.ok(upload >= 0 && upload < review && review < activate, calls);
    assert.ok(operations.slice(review + 1, activate).some(line => line.startsWith('wrangler deployments status ')));
    assert.ok(operations.slice(review + 1, activate).some(line => line.startsWith('gh api ')));
    assert.match(calls,/wrangler versions upload .*--keep-vars/);assert.doesNotMatch(calls,/wrangler (?:deploy|d1) /);
    assert.match(summary,/No D1 schema, table counts, or Time Travel bookmark were checked/);
    assert.ok(summary.includes('Serving Worker version: `'+uploadedId+'`'));assert.doesNotMatch(summary,/synthetic-token|original/);
  }finally{f.cleanup();}
});

test('a repeat release verifies the serving version and assets without submitting another deployment', () => {
  const f = fixture();
  try {
    const result = f.run({CI_MOCK_ALREADY_SERVING: '1'});
    assert.equal(result.status, 0, result.stderr);
    const calls = readFileSync(f.log, 'utf8');
    assert.equal(existsSync(f.state), false);
    assert.ok(calls.includes('/inventory.js'));
    assert.doesNotMatch(calls, /wrangler versions (?:upload|deploy) /);
    assert.match(readFileSync(f.summary, 'utf8'), /already serving/);
  } finally {
    f.cleanup();
  }
});

test('a change to the serving version during preflight stops deployment', () => {
  const f = fixture();
  try {
    const result = f.run({CI_MOCK_DEPLOYMENT_MOVED: '1'});
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /serving deployment changed during preflight/);
    assert.equal(existsSync(f.state), false);
  } finally {
    f.cleanup();
  }
});

test('catalog pushes accept the source-count fixture and require manual release for changes to executable tests', () => {
  for (const [event, hasOtherChanges, shouldDeploy] of [
    ['push', false, true],
    ['push', true, false],
    ['workflow_dispatch', true, true],
  ]) {
    const f = fixture();
    try {
      const repo = path.join(f.dir, 'catalog');
      const countFile = path.join(repo, 'tests/fixtures/catalog-source-count.json');
      const inventory = path.join(repo, 'public/inventory.js');
      const testFile = path.join(repo, 'tests/public-provenance-projection.test.mjs');
      mkdirSync(path.dirname(countFile), {recursive: true});
      mkdirSync(path.dirname(inventory), {recursive: true});
      writeFileSync(inventory, 'window.NYC_INVENTORY = {};\n');
      writeFileSync(countFile, '644\n');
      writeFileSync(testFile, 'import "node:test";\n');
      execFileSync('git', ['init', '--quiet'], {cwd: repo});
      execFileSync('git', ['add', '.'], {cwd: repo});
      writeFileSync(inventory, 'window.NYC_INVENTORY = {records: []};\n');
      writeFileSync(countFile, '645\n');
      if (hasOtherChanges) writeFileSync(testFile, 'throw new Error();\n');
      const r = f.run({GITHUB_EVENT_NAME: event, CI_MOCK_DIFF_REPO: repo, CI_MOCK_ORIGINAL_PATH: process.env.PATH});
      assert.equal(r.status === 0, shouldDeploy, r.stderr);
      assert.equal(existsSync(f.state), shouldDeploy);
      if (!shouldDeploy) assert.match(r.stderr, /Changes outside the catalog/);
      const calls = readFileSync(f.log, 'utf8');
      if (event === 'push') assert.ok(calls.includes('git diff --quiet 1234567 '+sha+' -- . '));
    } finally {
      f.cleanup();
    }
  }
});

test('changed map HTML or an affected UI asset fails release readback',()=>{
  for(const [overrides,pattern] of [[{CI_MOCK_HTML_CHANGED:'1'},/Delivered map HTML differs/],...['inventory.js','account.js','account-state.js','record-editor.js','registration-policy.js','contribution-form.css'].map(name=>[{CI_MOCK_BAD_ASSET:name},new RegExp('Delivered '+name.replaceAll('.','\\.')+' differs')])]){
    const f=fixture();try{const r=f.run(overrides);assert.notEqual(r.status,0);assert.match(r.stderr,pattern);assert.equal(existsSync(f.state),true);}finally{f.cleanup();}
  }
});

test('migration drift, changed main, wrong checkout or binding stop before deploy',()=>{
  for(const [env,pattern] of [[{CI_MOCK_MIGRATION_DIFF:'1'},/Migration changes need separate review/],[{CI_MOCK_MAIN_CHANGED:'1'},/Main changed before preflight/],[{CI_MOCK_MAIN_CHANGES_ON_CALL:'2'},/Main changed before deployment/],[{CI_MOCK_WRONG_CHECKOUT:'1'},/Checkout differs/],[{CI_MOCK_DIRTY_SOURCE:'1'},/Tracked source changed/],[{CI_MOCK_UNKNOWN_TAG:'1'},/no resolvable source tag/],[{CI_MOCK_WRONG_DB:'1'},/database binding does not match/],[{CI_MOCK_UNKNOWN_BINDING:'1'},/unreviewed binding type/],[{CI_MOCK_UNKNOWN_VARIABLE:'1'},/unreviewed variable/],[{CI_MOCK_UNKNOWN_SECRET:'1'},/unreviewed secret binding/]]){
    const f=fixture();try{const r=f.run(env);assert.notEqual(r.status,0);assert.match(r.stderr,pattern);assert.equal(existsSync(f.state),false);}finally{f.cleanup();}
  }
});

test('deploy-time build, resource additions and migrations fail closed',()=>{
  const changes=[
    config=>{config.build.command='node migrate.mjs';},
    config=>{config.migrations=[{tag:'v1',new_sqlite_classes:['Example']}];},
    config=>{config.d1_databases[0].migrations_dir='drizzle';},
    config=>{config.kv_namespaces=[{binding:'OTHER',id:'x'}];},
    config=>{config.vars.MAP_ACCOUNTS_ENABLED='false';},
    config=>{config.observability={enabled:true,head_sampling_rate:1};},
    config=>{config.rules.push({type:'CommonJS',globs:['**/*.cjs']});},
    config=>{config.unsafe={bindings:[{name:'EXTRA',type:'custom'}]};},
  ];
  for(const change of changes){const f=fixture();try{const config=expectedConfig();change(config);writeFileSync(f.config,JSON.stringify(config));const r=f.run({});assert.notEqual(r.status,0);assert.equal(existsSync(f.state),false);}finally{f.cleanup();}}
});

test('uncertain deploy or failed readback requires inspection before retry',()=>{
  for(const [env,pattern] of [[{CI_MOCK_DEPLOY_ERROR:'1'},/Deployment outcome uncertain/],[{CI_MOCK_WRONG_TAG:'1'},/Inspect the deployment before retrying/],[{CI_MOCK_CHANGED_VAR:'1'},/Could not verify serving bindings/],[{CI_MOCK_REMOVED_SECRET:'1'},/Inspect the deployment before retrying/],[{CI_MOCK_ROSTER_OPEN:'1'},/Signed-out roster protection/],[{CI_MOCK_ASSET_CHANGED:'1'},/Delivered app.js differs/],[{CI_MOCK_MAIN_CHANGED_AFTER_ACTIVATION:'1'},/Main changed during the release/]]){
    const f=fixture();try{const r=f.run(env);assert.notEqual(r.status,0);assert.match(r.stderr,pattern);assert.equal(existsSync(f.state),true);assert.doesNotMatch(r.stderr,/synthetic-token|original/);}finally{f.cleanup();}
  }
});

test('failed uploads and invalid upload receipts never move production traffic', () => {
  const cases = [
    {CI_MOCK_UPLOAD_ERROR: '1'},
    ...['missing', 'invalid-json', 'duplicate', 'wrong-worker', 'wrong-id'].map(value => ({CI_MOCK_RECEIPT: value})),
  ];
  for (const env of cases) {
    const f = fixture();
    try {
      const r = f.run(env);
      assert.notEqual(r.status, 0, JSON.stringify(env));
      assert.ok(existsSync(f.state + '.uploaded'));
      assert.doesNotMatch(readFileSync(f.log,'utf8'), /wrangler versions deploy /);
      assert.equal(existsSync(f.state), false);
    } finally { f.cleanup(); }
  }
});

test('a newly uploaded version can take a second lookup to become visible before promotion', () => {
  const f = fixture();
  try {
    const result = f.run({CI_MOCK_DELAYED_VERSION_LOOKUP: '1'});
    assert.equal(result.status, 0, result.stderr);
    const calls = readFileSync(f.log, 'utf8').trim().split('\n');
    const uploads = calls.filter(line => line.startsWith('wrangler versions upload '));
    const promotions = calls.filter(line => line.startsWith('wrangler versions deploy '));
    assert.equal(uploads.length, 1);
    assert.equal(promotions.length, 1);
    assert.ok(promotions[0].startsWith('wrangler versions deploy ' + uploadedId + '@100 '));
    const beforePromotion = calls.slice(calls.indexOf(uploads[0]) + 1, calls.indexOf(promotions[0]));
    assert.equal(beforePromotion.filter(line => line.startsWith('wrangler versions view ' + uploadedId + ' ')).length, 2);
    assert.ok(readFileSync(f.summary, 'utf8').includes('Serving Worker version: `' + uploadedId + '`'));
  } finally { f.cleanup(); }
});

test('candidate metadata and current deployment must still match before assigning traffic', () => {
  for (const flag of ['CI_MOCK_BAD_CANDIDATE_TAG','CI_MOCK_BAD_CANDIDATE_VAR','CI_MOCK_CANDIDATE_REMOVED_SECRET','CI_MOCK_MAIN_CHANGED_AFTER_UPLOAD','CI_MOCK_DEPLOYMENT_MOVED_AFTER_UPLOAD']) {
    const f = fixture();
    try {
      const r = f.run({[flag]: '1'});
      assert.notEqual(r.status, 0, flag);
      assert.ok(existsSync(f.state + '.uploaded'));
      assert.doesNotMatch(readFileSync(f.log,'utf8'), /wrangler versions deploy /);
      assert.equal(existsSync(f.state), false);
    } finally { f.cleanup(); }
  }
});

test('a different sole serving version with the same tag does not satisfy activation readback', () => {
  const f = fixture();
  try {
    const r = f.run({CI_MOCK_STALE_SAME_TAG: '1'});
    assert.notEqual(r.status, 0);
    assert.equal(readFileSync(f.state, 'utf8'), uploadedId);
    assert.doesNotMatch(readFileSync(f.summary, 'utf8'), /Serving Worker version:/);
    assert.doesNotMatch(readFileSync(f.log,'utf8'), /curl .*inventory\.js/);
  } finally { f.cleanup(); }
});

test('the public subdomain and preview route settings are checked before uploading', () => {
  for (const flag of ['CI_MOCK_DISABLED_SUBDOMAIN', 'CI_MOCK_PREVIEW_ROUTES']) {
    const f = fixture();
    try {
      const result = f.run({[flag]: '1'});
      assert.notEqual(result.status, 0, flag);
      assert.equal(existsSync(f.state + '.uploaded'), false);
      assert.equal(existsSync(f.state), false);
    } finally { f.cleanup(); }
  }
});

test('catalog readback waits for the ordinary URL to serve the new bytes and bounds the retry period', () => {
  const catalogUrl = 'https://hauntologies-nyc.ailab-452.workers.dev/inventory.js';
  const cases = [
    ['CI_MOCK_STALE_INVENTORY_READS', 2, 3, true],
    ['CI_MOCK_STALE_INVENTORY_READS', 20, 12, false],
    ['CI_MOCK_FAILED_INVENTORY_READS', 2, 3, true],
    ['CI_MOCK_FAILED_INVENTORY_READS', 20, 12, false],
  ];
  for (const [flag, failures, expectedReads, shouldSucceed] of cases) {
    const f = fixture();
    try {
      const result = f.run({[flag]: String(failures)});
      assert.equal(result.status === 0, shouldSucceed, result.stderr);
      if (!shouldSucceed) {
        const diagnostic = flag === 'CI_MOCK_FAILED_INVENTORY_READS'
          ? /Could not read inventory\.js from the public URL after 12 reads/
          : /Delivered inventory\.js differs from the prepared file after 12 reads/;
        assert.match(result.stderr, diagnostic);
      }
      const calls = readFileSync(f.log, 'utf8').trim().split('\n');
      const uploads = calls.filter(line => line.startsWith('wrangler versions upload '));
      const activations = calls.filter(line => line.startsWith('wrangler versions deploy '));
      assert.equal(uploads.length, 1);
      assert.equal(activations.length, 1);
      assert.ok(activations[0].includes(uploadedId + '@100 '));
      const reads = calls.filter(line => line.startsWith('curl ') && line.includes('/inventory.js'));
      assert.equal(reads.length, expectedReads);
      for (const line of reads) assert.equal(line.split(' ').find(arg => arg.startsWith('https://')), catalogUrl);
      assert.ok(calls.indexOf(reads[0]) > calls.indexOf(activations[0]));
      assert.equal(calls.filter(line => line === 'sleep 5').length, expectedReads - 1);
    } finally { f.cleanup(); }
  }
});
