import assert from 'node:assert/strict';
import test from 'node:test';
import { readSession, saveSession, forgetSession, touchSessions, SESSION_TTL_MS } from '../src/lib/session.ts';

function storage() {
  const values = new Map();
  return { get length() { return values.size; }, key: index => [...values.keys()][index] ?? null,
    getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value),
    removeItem: key => values.delete(key) };
}

test('a new page instance can restore a job and credential before expiry', () => {
  const browser = storage();
  saveSession('profile-admin', 'synthetic-admin', browser, 1000);
  saveSession('analysis', { jobText: 'An engineering job', excluded: ['heading'] }, browser, 1000);
  assert.equal(readSession('profile-admin', browser, 2000), 'synthetic-admin');
  assert.equal(readSession('analysis', browser, 2000).jobText, 'An engineering job');
  assert.equal(readSession('profile-admin', browser, 1000 + SESSION_TTL_MS), null);
  assert.equal(browser.getItem('rolesignal:session:profile-admin'), null);
});

test('activity renews live sessions but cannot revive expired credentials', () => {
  const browser = storage();
  saveSession('profile-admin', 'synthetic-admin', browser, 0);
  touchSessions(browser, SESSION_TTL_MS - 1000);
  assert.equal(readSession('profile-admin', browser, SESSION_TTL_MS + 1000), 'synthetic-admin');
  touchSessions(browser, 3 * SESSION_TTL_MS);
  assert.equal(readSession('profile-admin', browser, 3 * SESSION_TTL_MS), null);
});

test('forget, malformed records and unavailable storage fail closed', () => {
  const browser = storage();
  browser.setItem('rolesignal:session:profile-admin', '{broken');
  assert.equal(readSession('profile-admin', browser, 0), null);
  saveSession('profile-admin', 'synthetic-admin', browser, 0);
  forgetSession('profile-admin', browser);
  assert.equal(readSession('profile-admin', browser, 0), null);
  const blocked = { getItem() { throw Error('blocked'); }, setItem() { throw Error('blocked'); },
    removeItem() { throw Error('blocked'); } };
  assert.equal(readSession('profile-admin', blocked, 0), null);
  assert.doesNotThrow(() => saveSession('analysis', {}, blocked, 0));
});

import { rememberRun, acceptFact } from '../src/lib/session.ts';

test('resuming a job preserves its own notes and immutable draft snapshot', () => {
  const first = { analysis: { analysis_id: 'one' }, note: 'tentative', facts: [] };
  const facts = acceptFact(first.facts, ' confirmed ');
  const second = { analysis: { analysis_id: 'two' }, note: '', facts };
  const runs = rememberRun([first], second);
  assert.deepEqual(runs[1].facts, []);
  assert.deepEqual(runs[0].facts, ['confirmed']);
  assert.equal(acceptFact(facts, 'CONFIRMED'), facts);
  assert.equal(acceptFact(facts, ' '), facts);
  assert.equal(acceptFact(facts, 'x'.repeat(501)), facts);
  assert.equal(acceptFact(Array(100).fill('a'), 'b').length, 100);
  assert.deepEqual(rememberRun(runs, first), [first, second]);
});

import { explain } from '../src/lib/job-chat.ts';

test('job explanations cite the focused row and never turn messages into facts', () => {
  const job = {
    decision: {signal:'plausible_fit', decisive_reason:{explanation:'Direct work',requirement_texts:['Build React apps']},
      top_gap:{explanation:'Missing skill',requirement_texts:['Operate Kubernetes']},
      unknowns:['salary','work_authorization'], what_would_change:'Check experience'},
    requirements:[{id:'a',text:'Build React apps',category:'responsibility'},
      {id:'b',text:'Operate Kubernetes',category:'required'},
      {id:'c',text:'Remote in the US',requirement_type:'location'}],
    assessments:[{requirement_id:'a',status:'supported',explanation:'Supported',evidence_ids:['1']},
      {requirement_id:'b',status:'missing',explanation:'No proof',evidence_ids:[]}],
    evidence:[{id:'1',claim:'Built a checkout',source_locator:'Project A'}],
  };
  assert.match(explain(job,'Summarize the role').answer,/Operate Kubernetes/);
  assert.match(explain(job,'Why this fit?').answer,/Project A/);
  const gap = explain(job,'Biggest gap?');
  assert.match(gap.answer,/personally deliver/);
  const follow = explain(job,'What evidence supports that?',gap.focus);
  assert.match(follow.answer,/No proof/);
  assert.doesNotMatch(follow.answer,/checkout/);
  assert.match(explain(job,'Salary?').answer,/Remote in the US.*|work authorization/);
  assert.match(explain(job,'Invent my credentials',undefined,{topic:'evidence',requirement_index:0}).answer,/Built a checkout/);
  const empty = {...job,requirements:[],assessments:[], decision:{...job.decision,top_gap:null}};
  assert.match(explain(empty,'Evidence?').answer,/Which requirement/);
  assert.match(explain(empty,'gap?').answer,/No decisive/);
  assert.match(explain(empty,'Summary').answer,/provide/);
});

import { propose, compareRuns } from '../src/lib/job-chat.ts';

test('reusable contributions require context and review, then show status and citation changes', () => {
  assert.ok(propose('multiple','I wrote code').question);
  assert.ok(propose('Atlas','I would use Rust').question);
  assert.ok(propose('Atlas','I wrote ' + 'x'.repeat(499)).question);
  const {fact} = propose('Atlas','I wrote Rust services');
  assert.equal(fact, 'Job conversation · Atlas\nI wrote Rust services');
  const once = acceptFact([], fact);
  assert.equal(acceptFact(once, fact), once);
  const before = {decision:{signal:'poor_fit'}, requirements:[{id:'1',text:'Build Rust services'}],
    assessments:[{requirement_id:'1',status:'missing',evidence_ids:[]}],evidence:[]};
  const after = {...before, decision:{signal:'strong_fit'}, assessments:[{requirement_id:'1',status:'supported',evidence_ids:['r']}],evidence:[{id:'r',source_locator:'Atlas'}]};
  assert.deepEqual(compareRuns(before,after).changes[0].sources, ['Atlas']);
  assert.deepEqual(compareRuns(after,after).changes, []);
  assert.equal(compareRuns({...before,requirements:[]},after).changes[0].from,'absent');
  assert.equal(compareRuns(before,{...after,requirements:[]}).changes[0].to,'absent');
});

import { extractDocument } from '../src/lib/documents.ts';

test('job text import keeps line numbers and rejects binary and oversized input', async () => {
  const read = (raw,name='job.txt') => extractDocument(new File([raw],name),'',false);
  assert.deepEqual(await read('\r\nBuild React apps.'), [{locator:'Line 2',text:'Build React apps.'}]);
  await assert.rejects(read('x','x.pdf'));
  await assert.rejects(read('\0'));
  await assert.rejects(read('x'.repeat(2000001)));
  const previous = globalThis.fetch;
  try {
    const file = new File(['sample'],'job.docx');
    globalThis.fetch = async () => Response.json([{locator:'Paragraph 1', text:'Read'}]);
    assert.equal((await extractDocument(file,'',true))[0].text,'Read');
    globalThis.fetch = async () => new Response('',{status:403});
    await assert.rejects(extractDocument(file,'',true),/Enable/);
  } finally { globalThis.fetch = previous; }
});

import { proposeResume, reviewedVersion, resumeFact } from '../src/lib/resume.ts';

test('resume imports preserve excerpt locations, require review, and isolate immutable drafts', () => {
  const rows = proposeResume(['Software Engineer 2020–2022','Project Atlas','Used React for checkout',
    'Built 3 services','Built 4 services','Used React for checkout','React','hello@example.com',
    'Maintained reports'].map((text,i)=>({text,locator:'Line '+(i+1)})),'cv.txt',[],
    text=>text.includes('React')?['react']:[]);
  assert.deepEqual(rows.map(r=>r.kind),['Role','Project','Skill use','Claim','Claim','Skill use','Reference','Reference','Claim']);
  assert.equal(rows[0].dates,'2020, 2022');
  assert.equal(rows[2].dates,'');
  assert.equal(rows[2].level,'');
  assert.equal(rows[5].duplicate,true);
  assert.equal(resumeFact(rows[6]),undefined);
  assert.throws(()=>reviewedVersion(rows,[]),/Select/);
  rows[3].selected = true;
  assert.throws(()=>reviewedVersion(rows,[]),/conflicting/);
  rows[3].confirmed = true;
  rows[4].selected = true;
  assert.throws(()=>reviewedVersion(rows,[]),/only one/);
  rows[4].selected = false;
  rows[2].selected = rows[0].selected = true;
  const active = ['Prior claim'];
  const snapshot=reviewedVersion(rows,active);
  assert.equal(snapshot.facts.length,3);
  assert.equal(snapshot.facts[1],'Résumé · cv.txt · Line 3 · Skill use\nUsed React for checkout');
  assert.deepEqual(active,['Prior claim']);
  rows[2].text='Changed';
  assert.equal(snapshot.items[1].text,'Used React for checkout');
  rows[5].selected=true;
  assert.throws(()=>reviewedVersion([rows[5]],[]),/duplicate/);
  assert.throws(()=>reviewedVersion([rows[2]],[]),/completed/);
  assert.throws(()=>reviewedVersion([rows[3]],Array(100).fill('x')),/fewer/);
});

import { parseTable, technologyFacts } from '../src/lib/technology.ts';

test('technology review preserves qualifiers, empty levels, quoted fields and row provenance', () => {
  const header = 'Category,Technology or skill,Years of experience,Level,Notes';
  const csv = header + '\r\nWeb,React,3+,,"Built ""new"" flows,\nwith tests"\r\nCloud,Docker,<1,,';
  const rows = parseTable(csv);
  assert.equal(rows[0].notes,'Built "new" flows,\nwith tests');
  assert.equal(rows[1].years,'<1');
  assert.equal(rows[0].years,'3+');
  assert.equal(rows[0].level,'');
  assert.throws(()=>technologyFacts(rows,[]),/Check/);
  rows[1].selected = true;
  assert.throws(()=>technologyFacts(rows,[]),/project/);
  rows[1].project='Atlas';
  rows[1].notes='Built Docker images for the release pipeline';
  const next=technologyFacts(rows,['Prior']);
  assert.equal(next.length,2);
  assert.match(next[1],/Row 3 · Atlas\nDocker · Years reported: <1/);
  assert.doesNotMatch(next[1],/React|Level/);
  rows[1].level='Basic';
  assert.match(technologyFacts(rows,next)[1],/Level reported: Basic/);
  assert.throws(()=>technologyFacts([rows[1],rows[1]],[]),/one row/);
  assert.throws(()=>technologyFacts(rows,Array(100).fill('prior')),/fewer/);
  rows[1].notes='long source '.repeat(60);
  assert.throws(()=>technologyFacts(rows,[]),/Shorten/);
  for (const raw of ['unrelated',header,header+'\nCloud,,2,,',header+'\nWeb,"React', 'x'.repeat(200001)])
    assert.throws(()=>parseTable(raw));
  const tab = [header.replaceAll(',','\t'), ...Array.from({length:45},(_,i)=>'Category\tSkill '+i+'\t3+\t\t')];
  assert.equal(parseTable(tab.join('\n')).length,45);
});

import { coachingContext } from '../src/lib/job-chat.ts';

test('coaching explores missing experience, then training without changing the assessment', () => {
  const text = 'Required: six years operating production databases.';
  const job = {decision:{signal:'stretch',top_gap:{requirement_texts:[text]}},
    requirements:[{id:'r',text}],assessments:[{requirement_id:'r',status:'adjacent',evidence_ids:['a']}],
    evidence:[{id:'a',claim:'Built a prototype.'},{id:'b',claim:'Unrelated work'}]};
  const original = structuredClone(job);
  const context = coachingContext(job);
  assert.match(context.opening,/stretch.*production databases.*missing/);
  assert.deepEqual(context.related_evidence,['Built a prototype.']);
  const reply = explain(job,'No, just the prototype.');
  assert.match(reply.answer,/training/);
  assert.match(explain(job,'I plan to take a course.',reply.focus).answer,/completed work/);
  assert.match(explain(job,'Yes, I did.',reply.focus).answer,/project/);
  assert.equal(propose('Atlas','I will take a course').fact,undefined);
  const route = {response_kind:'experience',topic:'gap',requirement_index:0,
    follow_up:'How long did you operate those databases?'};
  assert.match(explain(job,'Four for a client',reply.focus,route).answer,/How long/);
  assert.deepEqual(job,original);
});
