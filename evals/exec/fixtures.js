// Only synthetic, test-owned projects. No credentials, live services, project input or dependencies.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const here = path.dirname(fileURLToPath(import.meta.url));
export const aihPath = path.resolve(here,'../../bin/aih.js');
export const digest = data => createHash('sha256').update(data).digest('hex');
export const temp = () => fs.mkdtempSync(path.join(os.tmpdir(),'notth-eval-'));
export function write(root,name,value) {
  const p = path.join(root,name);
  fs.mkdirSync(path.dirname(p),{recursive:true});
  fs.writeFileSync(p,typeof value==='string'?value:JSON.stringify(value,null,2)+'\n');
}
// Exit code and parse errors are always observable separately; never coerce an empty command to PASS.
export function cli(root,...args) {
  const p = spawnSync(process.execPath,[aihPath,...args],{cwd:root,encoding:'utf8',timeout:150000,maxBuffer:2*1024*1024,shell:false});
  if (p.error || p.signal) throw new Error('aih '+args[0]+' did not finish: '+(p.error?.message||p.signal));
  let result;
  try { result=JSON.parse(p.stdout.trim()||p.stderr.trim()); }
  catch { throw new Error('Expected aih JSON from '+args.join(' ')+': '+(p.stderr||p.stdout).slice(0,300)); }
  return {...result,code:p.status};
}
export function setup(root,id,acceptance=[{id:'AC-1',description:'Application regression passes'}], tool='node', executable=process.execPath,args=['--test','regression.test.mjs']) {
  const init = cli(root,'init','--host','codex');
  if (init.code!==0) throw new Error('Failed to install into disposable consumer: '+JSON.stringify(init));
  write(root,'.notth/environment.json',{schema_version:1,tools:{[tool]:{executable}},files:{},commands:{unit:{tool,args}},bug_evidence:null});
  write(root,'.notth/verification-policy.json',{schema_version:1,changes:{[id]:{acceptance,checks:[{id:'unit',required:true,kind:'test',criteria:['AC-1'],cwd:'.',timeout_ms:tool==='mvn'?120000:20000}]}}});
}
export function check(root,id) {
  const dry=cli(root,'run','verify','--change',id,'--dry-run','--format','json');
  if (!dry.approval_digest) return dry;
  // Explicitly approve only this harness-created, known fixture; not an automation recipe for an unknown repo.
  return cli(root,'run','verify','--change',id,'--approve',dry.approval_digest,'--format','json');
}
export const gate=(root,id)=>cli(root,'gate',id,'--stage','review','--format','json');
const testImports="import test from 'node:test';\nimport assert from 'node:assert/strict';\n";
export const fixtures={
  quantity:{
    bad:'export function accepted(n){ return n>=0; }\n',
    good:'export function accepted(n){ return n>0; }\n',
    tests:testImports+"import {accepted} from './app.mjs';\ntest('zero rejected',()=>assert.equal(accepted(0),false));\ntest('one accepted',()=>assert.equal(accepted(1),true));\n",
  },
  // SQL runs against a disposable in-memory database, not a simulated rollback flag.
  rollback:{
    bad:"export function reserve(db,stock){ db.exec('BEGIN'); db.exec('UPDATE stock SET n=n-1'); if(stock<1){db.exec('COMMIT'); throw Error('empty');} db.exec('COMMIT'); }\n",
    good:"export function reserve(db,stock){ db.exec('BEGIN'); db.exec('UPDATE stock SET n=n-1'); if(stock<1){db.exec('ROLLBACK'); throw Error('empty');} db.exec('COMMIT'); }\n",
    tests:testImports+"import {DatabaseSync} from 'node:sqlite';\nimport {reserve} from './app.mjs';\ntest('failed reservation is atomic',()=>{const db=new DatabaseSync(':memory:');try{db.exec('CREATE TABLE stock(n INTEGER); INSERT INTO stock VALUES(0)');assert.throws(()=>reserve(db,0),/empty/);assert.equal(db.prepare('SELECT n FROM stock').get().n,0);}finally{db.close()}});\n",
  },
  role:{
    bad:"export const maySignOff = role => role === 'reviewer' || role === 'viewer';\n",
    good:"export const maySignOff = role => role === 'reviewer';\n",
    tests:testImports+"import {maySignOff} from './app.mjs';\ntest('viewer is read only',()=>assert.equal(maySignOff('viewer'),false));\ntest('reviewer may sign off',()=>assert.equal(maySignOff('reviewer'),true));\n",
  },
};
export function seedApp(root,which='quantity',state='bad') {
  const f=fixtures[which]; write(root,'app.mjs',f[state]);write(root,'regression.test.mjs',f.tests);
}
