import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, expect, it } from 'vitest';
import {
  createLocalAgentConnections,
  type AgentTransportContext,
  type AgentTransportEvent,
} from '../../../plugin/agent/index.js';

const temporary: string[] = [];
afterEach(async () => {
  await Promise.all(temporary.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

async function peer(
  platformId: string,
  script: string,
  allowFullAccess = false,
  allowAcpApprovals = false,
) {
  const cwd = await mkdtemp(path.join(os.tmpdir(), 'comet-cli-peer-'));
  temporary.push(cwd);
  const executable = path.join(cwd, 'peer.cjs');
  await writeFile(
    executable,
    `const args=process.argv.slice(2);
 if(args.includes('--version')){console.log('18.12.5');process.exit(0)}
 const send=f=>console.log(JSON.stringify(f));
 if(args.includes('auth')){send({loggedIn:true});process.exit(0)}
 if(args.includes('--help')){console.log('--prompt --cwd --mode stream-json');process.exit(0)}
 if(args.includes('--prompt')&&args.includes('plan')){send({type:'result',response:'final'});process.exit(0)}
 require('node:readline').createInterface({input:process.stdin}).on('line',line=>{
 const frame=JSON.parse(line);const {id,type,method,params}=frame;
 const reply=data=>send({id,type:'response',command:type,success:true,data});
 ${script}
 });`,
  );
  const local = createLocalAgentConnections({
    allowPlatformPermissions: true,
    allowFullAccess,
    allowAcpApprovals,
    executables: { [platformId]: { command: process.execPath, args: [executable] } },
  });
  const details = await local.inspect(platformId, { cwd });
  const context: AgentTransportContext = {
    sessionId: 'comet',
    turnId: 'turn',
    binding: {
      projectRoot: cwd,
      worktreeRoot: cwd,
      cwd,
      connection: details.connection!,
      executionScope: details.executionScopes[0],
    },
    signal: AbortSignal.timeout(6000),
  };
  return {
    details,
    cwd,
    context,
    transport: details.connection && local.resolveTransport(details.connection),
  };
}

it('accepts a confirmed ACP model after an earlier mode notification', async () => {
  const { context, transport, cwd } = await peer(
    'gemini',
    `
 const options=currentValue=>[
 {id:'model',category:'model',type:'select',currentValue,options:[{value:'x'},{value:'y'}]},
 {id:'access',category:'mode',type:'select',currentValue:'plan',options:[{value:'plan'},{value:'edit'}]}];
 if(method==='initialize')send({id,result:{protocolVersion:1,agentCapabilities:{}}});
 if(method==='session/new')send({id,result:{sessionId:'S',configOptions:options('x')}});
 if(method==='session/set_config_option')console.log([
 {method:'session/update',params:{sessionId:'S',update:{sessionUpdate:'current_mode_update',currentModeId:'plan'}}},
 {id,result:{configOptions:options('y')}}].map(x=>JSON.stringify(x)).join('\\n'));
 if(method==='session/prompt'){require('node:fs').appendFileSync('submitted','yes');send({id,result:{stopReason:'end_turn'}})}`,
  );
  const events: AgentTransportEvent[] = [];
  await transport!.send(
    { ...context, model: 'y', configValues: [{ id: 'access', value: 'plan' }] },
    'hello',
    (e) => events.push(e),
  );
  expect(await readdir(cwd)).toContain('submitted');
  expect(events.at(-1)).toMatchObject({ type: 'terminal', status: 'completed' });
});

it('rejects an ACP setting overridden immediately after the setter response', async () => {
  const { context, transport, cwd } = await peer(
    'gemini',
    `
 const options=currentValue=>[{id:'access',category:'mode',type:'select',currentValue,options:[{value:'plan'},{value:'edit'}]}];
 if(method==='initialize')send({id,result:{protocolVersion:1,agentCapabilities:{}}});
 if(method==='session/new')send({id,result:{sessionId:'S',configOptions:options('edit')}});
 if(method==='session/set_config_option')console.log([ {id,result:{configOptions:options('plan')}},{method:'session/update',params:{sessionId:'S',update:{sessionUpdate:'config_option_update',configOptions:options('edit')}}} ].map(x=>JSON.stringify(x)).join('\\n'));
 if(method==='session/prompt'){require('node:fs').writeFileSync('submitted','yes');send({id,result:{stopReason:'end_turn'}})}`,
  );
  const events: AgentTransportEvent[] = [];
  await transport!.send(
    { ...context, configValues: [{ id: 'access', value: 'plan' }] },
    'hello',
    (e) => events.push(e),
  );
  expect(await readdir(cwd)).not.toContain('submitted');
  expect(events.at(-1)).toMatchObject({ type: 'terminal', status: 'failed' });
});

it('rejects a conflicting ACP setter response after an earlier matching notification', async () => {
  const { context, transport, cwd } = await peer(
    'gemini',
    `
 const options=currentValue=>[{id:'access',category:'mode',type:'select',currentValue,options:[{value:'plan'},{value:'edit'}]}];
 if(method==='initialize')send({id,result:{protocolVersion:1,agentCapabilities:{}}});
 if(method==='session/new')send({id,result:{sessionId:'S',configOptions:options('edit')}});
 if(method==='session/set_config_option')console.log([ {method:'session/update',params:{sessionId:'S',update:{sessionUpdate:'config_option_update',configOptions:options('plan')}}},{id,result:{configOptions:options('edit')}} ].map(x=>JSON.stringify(x)).join('\\n'));
 if(method==='session/prompt'){require('node:fs').writeFileSync('submitted','yes');send({id,result:{stopReason:'end_turn'}})}`,
  );
  const events: AgentTransportEvent[] = [];
  await transport!.send(
    { ...context, configValues: [{ id: 'access', value: 'plan' }] },
    'hello',
    (e) => events.push(e),
  );
  expect(await readdir(cwd)).not.toContain('submitted');
  expect(events.at(-1)).toMatchObject({ type: 'terminal', status: 'failed' });
});

it('reconfirms a legacy ACP mode changed during model selection', async () => {
  const { context, transport, cwd } = await peer(
    'gemini',
    `
 const options=currentValue=>[{id:'model',category:'model',type:'select',currentValue,options:[{value:'x'},{value:'y'}]}];
 if(method==='initialize')send({id,result:{protocolVersion:1,agentCapabilities:{}}});
 if(method==='session/new')send({id,result:{sessionId:'S',configOptions:options('x'),modes:{currentModeId:'plan',availableModes:[{id:'edit'},{id:'plan'}]}}});
 if(method==='session/set_config_option'){
 send({method:'session/update',params:{sessionId:'S',update:{sessionUpdate:'current_mode_update',currentModeId:'edit'}}});
 send({id,result:{configOptions:options('y')}});
 }
 if(method==='session/set_mode')send({id,result:{currentModeId:'edit'}});
 if(method==='session/prompt'){require('node:fs').writeFileSync('submitted','yes');send({id,result:{stopReason:'end_turn'}})}`,
  );
  const events: AgentTransportEvent[] = [];
  await transport!.send(
    { ...context, model: 'y', configValues: [{ id: 'mode', value: 'plan' }] },
    'hello',
    (e) => events.push(e),
  );
  expect(await readdir(cwd)).not.toContain('submitted');
  expect(events.at(-1)).toMatchObject({ type: 'terminal', status: 'failed' });
});

it('merges ACP content and raw images across partial updates and clears each independently', async () => {
  const { context, transport } = await peer(
    'gemini',
    `
 if(method==='initialize')send({id,result:{protocolVersion:1,agentCapabilities:{}}});
 if(method==='session/new')send({id,result:{sessionId:'S'}});
 if(method==='session/prompt'){
 const image=data=>({type:'image',mimeType:'image/png',data});
 for(const fields of [{content:[{type:'content',content:image('AAAA')}]},{rawOutput:{content:[image('BBBB')]}},{content:[]},{rawOutput:{content:[]}}])
 send({method:'session/update',params:{sessionId:'S',update:{sessionUpdate:'tool_call_update',toolCallId:'T',...fields}}});
 send({id,result:{stopReason:'end_turn'}})}`,
  );
  const events: AgentTransportEvent[] = [];
  await transport!.send(context, 'hello', (e) => events.push(e));
  expect(
    events
      .filter((e) => e.type === 'tool')
      .map((t) => t.resources?.map((r) => r.image?.split(',')[1])),
  ).toEqual([['AAAA'], ['AAAA', 'BBBB'], ['BBBB'], []]);
});

it('scans long hyphen separators without rescanning each credential prefix', async () => {
  const { redactAgentText } = await import('../../../platform/agent/agent-content.js');
  const line = '-'.repeat(65536);
  const start = performance.now();
  const cleaned = redactAgentText(line + ' --client-secret private');
  expect(cleaned).toBe(line + ' --client-secret [redacted]');
  expect(performance.now() - start).toBeLessThan(1000);
});

it('masks prefixed credential arguments in tool previews', async () => {
  const { protectAgentPreview } = await import('../../../platform/agent/agent-content.js');
  const command = 'tool --access-token private1 --client-secret "private2 value" --other keep';
  expect(protectAgentPreview({ type: 'tool', command }).command).toBe(
    'tool --access-token [redacted] --client-secret "[redacted]" --other keep',
  );
});

it('blocks an ACP prompt when reasoning selection changes the requested model', async () => {
  const { context, transport, cwd } = await peer(
    'gemini',
    `
 const config=(model,effort)=>[
 {id:'model',category:'model',type:'select',currentValue:model,options:[{value:'smart'},{value:'quick'}]},
 {id:'thought',category:'thought_level',type:'select',currentValue:effort,options:[{value:'low'},{value:'high'}]}];
 if(method==='initialize')send({id,result:{protocolVersion:1,agentCapabilities:{}}});
 if(method==='session/new')send({id,result:{sessionId:'S',configOptions:config('smart','low')}});
 if(method==='session/set_config_option')send({id,result:{configOptions:config('quick','high')}});
 if(method==='session/prompt'){require('node:fs').writeFileSync('submitted','yes');send({id,result:{stopReason:'end_turn'}})}`,
  );
  const events: AgentTransportEvent[] = [];
  await transport!.send({ ...context, model: 'smart', reasoningEffort: 'high' }, 'hello', (e) =>
    events.push(e),
  );
  expect(await readdir(cwd)).not.toContain('submitted');
  expect(events.at(-1)).toMatchObject({ type: 'terminal', status: 'failed' });
});

it('updates the advertised ACP mode from matching legacy mode notifications', async () => {
  const { context, transport } = await peer(
    'gemini',
    `
if(method==='initialize')send({id,result:{protocolVersion:1,agentCapabilities:{}}});
if(method==='session/new')send({id,result:{sessionId:'S',modes:{currentModeId:'edit',availableModes:[{id:'edit'},{id:'plan'}]},configOptions:[{id:'access',category:'mode',type:'select',currentValue:'edit',options:[{value:'edit'},{value:'plan',name:'Plan'}]}]}});
if(method==='session/prompt'){
for(const [sessionId,currentModeId] of [['S','plan'],['other','edit'],['S','unrelated']])send({method:'session/update',params:{sessionId,update:{sessionUpdate:'current_mode_update',currentModeId}}});
send({id,result:{stopReason:'end_turn'}})}`,
  );
  const events: AgentTransportEvent[] = [];
  await transport!.send(context, 'hello', (e) => events.push(e));
  const changes = events.filter((e) => e.type === 'session-config');
  expect(changes[0]).toMatchObject({ values: [{ id: 'access', value: 'edit' }] });
  expect(changes.at(-1)).toMatchObject({
    values: [{ id: 'access', value: 'plan', label: 'Plan' }],
  });
});

it('retains raw ACP tool images alongside text and deduplicates repeated resources', async () => {
  const { context, transport } = await peer(
    'gemini',
    `
if(method==='initialize')send({id,result:{protocolVersion:1,agentCapabilities:{}}});
if(method==='session/new')send({id,result:{sessionId:'S'}});
if(method==='session/prompt'){
const image={type:'image',mimeType:'image/png',data:'AAAA'};
const text={type:'content',content:{type:'text',text:'done'}};
for(const content of [[text],[text,{type:'content',content:image},{type:'content',content:{...image,data:'BBBB'}}]])send({method:'session/update',params:{sessionId:'S',update:{sessionUpdate:'tool_call_update',toolCallId:'Q',rawOutput:{content:[image]},content}}});
send({id,result:{stopReason:'end_turn'}})}`,
  );
  const events: AgentTransportEvent[] = [];
  await transport!.send(context, 'hello', (e) => events.push(e));
  const tools = events.filter((e) => e.type === 'tool');
  expect(tools[0]).toMatchObject({
    detail: 'done',
    resources: [{ image: 'data:image/png;base64,AAAA' }],
  });
  expect(tools[1].resources?.map((r) => r.image).sort()).toEqual([
    'data:image/png;base64,AAAA',
    'data:image/png;base64,BBBB',
  ]);
});

const pi = `if(!args.includes('rpc'))process.exit(2);
 if(type==='get_state')reply({sessionId:'original',isStreaming:false,isCompacting:false,model:{provider:'local',id:'one'}});
 if(type==='get_available_models')reply({models:[{id:'one',provider:'local',name:'One'}]});
 if(type==='set_model')reply({provider:frame.provider,id:frame.modelId});`;

it('stops during Pi initialization without submitting a prompt', async () => {
  const { context, transport, cwd } = await peer(
    'pi',
    pi +
      `if(type==='prompt'){
      require('node:fs').writeFileSync('submitted','yes');
      reply({disposition:'started'});
      send({type:'agent_settled',aborted:false});
    }`,
  );
  const events: AgentTransportEvent[] = [];
  const sent = transport!.send(context, 'do not send', (e) => events.push(e));
  const [stop, send] = await Promise.allSettled([transport!.stop!(context), sent]);
  expect(await readdir(cwd)).not.toContain('submitted');
  expect([stop.status, send.status]).toEqual(['fulfilled', 'fulfilled']);
  expect(events).toEqual([{ type: 'terminal', status: 'stopped' }]);
});

it('connects Oh My Pi through RPC and waits for its own settled prompt', async () => {
  const { context, details, transport, cwd } = await peer(
    'oh-my-pi',
    pi +
      `
 if(type==='prompt'){
 if(!args.includes('--resume')||!args.includes('original')||args.includes('--no-session'))process.exit(3);
 reply({agentInvoked:true});
 send({type:'prompt_result',id:'foreign',status:'error',sessionSettled:true});
 send({type:'message_update',assistantMessageEvent:{type:'text_delta',delta:'answer'}});
 send({type:'prompt_result',id,status:'completed',sessionSettled:false});
 send({type:'message_update',assistantMessageEvent:{type:'text_delta',delta:'!'}});
 send({type:'session_settled'});
 }`,
  );
  expect(details.status).toBe('protocol-ready');
  expect(await transport!.listModels!(cwd)).toMatchObject([{ id: 'local/one' }]);
  const events: AgentTransportEvent[] = [];
  await transport!.send(
    { ...context, model: 'local/one', platformSessionId: 'original' },
    'hello',
    (e) => events.push(e),
  );
  expect(events.filter((e) => e.type === 'message')).toMatchObject([
    { text: 'answer' },
    { text: '!' },
  ]);
  expect(events.at(-1)).toEqual({ type: 'terminal', status: 'completed' });
  await expect(
    transport!.send({ ...context, platformSessionId: 'different' }, 'hello', () => {}),
  ).rejects.toThrow(/session/i);
});

it('reports missing Oh My Pi configuration without exposing stderr or offering a connection', async () => {
  const { details } = await peer(
    'oh-my-pi',
    `console.error('No default model selected. Use /login. private-token');process.exit(1)`,
  );
  expect(details.status).toBe('needs-model');
  expect(details.connection).toBeUndefined();
  expect(JSON.stringify(details)).not.toContain('private-token');
});

it('uses Pi settlement rather than treating a prompt receipt as an answer', async () => {
  const { context, transport } = await peer(
    'pi',
    pi +
      `
 if(type==='prompt'){
 reply({disposition:'started'});
 send({type:'agent_start'});
 send({type:'agent_settled',parentToolCallId:'nested',aborted:true});
 send({type:'agent_settled',aborted:false});
 }`,
  );
  const events: AgentTransportEvent[] = [];
  await transport!.send(context, 'hi', (e) => events.push(e));
  expect(events.at(-1)).toEqual({ type: 'terminal', status: 'completed' });
});

it('resumes an ACP chat with the selected model, declines unapproved calls and ignores replay', async () => {
  const { context, transport, cwd, details } = await peer(
    'gemini',
    `
 const sendResult=result=>send({jsonrpc:'2.0',id,result});
 const sessionId='original';
 const model=currentValue=>({category:'model',type:'select',id:'model',currentValue,options:[{value:'quick',name:'Quick'},{value:'smart',name:'Smart'}]});
 const thought=currentValue=>({category:'thought_level',type:'select',id:'thinking',currentValue,options:[{value:'low'},{value:'high'}]});
 if(!args.includes('--acp'))process.exit(9);
 if(method==='initialize') sendResult({protocolVersion:1,agentCapabilities:{sessionCapabilities:{resume:{}}}});
 if(method==='session/new')sendResult({sessionId,configOptions:[model('smart'),thought('low')]});
 const message=text=>send({method:'session/update',params:{sessionId,update:{sessionUpdate:'agent_message_chunk',content:{type:'text',text}}}});
 if(method==='session/resume'){
 if(params.sessionId!==sessionId)process.exit(10);
 message('replay');sendResult({configOptions:[model('quick'),thought('low')]});
 }
 if(method==='session/set_config_option'){
 if(params.configId==='model')globalThis.model=params.value;
 else globalThis.level=params.value;
 sendResult({configOptions:[model(globalThis.model),thought(globalThis.level||'low')]});
 }
 if(method==='session/prompt'){
 if(globalThis.model!=='smart'||globalThis.level!=='high'||params.sessionId!==sessionId)process.exit(3);
 globalThis.prompt=id;
 send({id:101,method:'session/request_permission',params:{sessionId}});
 }
 if(id===101&&frame.result?.outcome.outcome==='cancelled'){
 send({method:'session/update',params:{sessionId,update:{sessionUpdate:'usage_update',size:8192,used:128}}});
 message('only live');send({id:globalThis.prompt,result:{stopReason:'end_turn'}});
 }
 `,
  );
  expect(details.status).toBe('protocol-ready');
  expect(details.executionScopes).toEqual(['platform']);
  expect(transport!.supportsFollowUp).toBe(true);
  expect(await transport!.listModels!(cwd)).toContainEqual(
    expect.objectContaining({ id: 'smart', supportedReasoningEfforts: ['low', 'high'] }),
  );
  await expect(
    transport!.send(
      { ...context, binding: { ...context.binding, executionScope: 'read-only' } },
      'no',
      () => {},
    ),
  ).rejects.toThrow(/scope/);
  const events: AgentTransportEvent[] = [];
  await transport!.send(
    { ...context, platformSessionId: 'original', model: 'smart', reasoningEffort: 'high' },
    'hi',
    (e) => events.push(e),
  );
  expect(events.filter((e) => e.type === 'message')).toMatchObject([{ text: 'only live' }]);
  expect(events).toContainEqual({ type: 'usage', contextTokens: 128, contextWindow: 8192 });
  expect(events.at(-1)).toEqual({ type: 'terminal', status: 'completed' });
});

it('discovers native ACP choices, applies only requested options and reports live changes', async () => {
  const { context, cwd, transport } = await peer(
    'gemini',
    `
 const result=result=>send({id,result});
 const modes={currentModeId:'legacy',availableModes:[{id:'legacy'}]};
 const options=()=>[
 {id:'access',category:'mode',name:'Access',type:'select',currentValue:globalThis.access??'plan',options:[{group:'basic',name:'Built-in',options:[{value:'plan',name:'Plan'},{value:'go',name:'Agent',description:'Can edit'}]}]},
 {id:'auto',type:'boolean',name:'Auto approve',currentValue:globalThis.auto??true},
 {id:'brain',category:'model',type:'select',currentValue:'one',options:[{value:'one'}]}];
 if(method==='initialize'&&params.clientCapabilities.session.configOptions.boolean)result({protocolVersion:1,agentCapabilities:{loadSession:true}});
 if(method==='session/new')result({sessionId:'new',configOptions:options(),modes});
 if(method==='session/load'&&params.sessionId==='original')result({configOptions:options(),modes});
 if(method==='session/set_config_option'){
 if(params.sessionId!=='original'||(params.configId==='auto'&&params.type!=='boolean'))process.exit(2);
 globalThis[params.configId]=params.value;
 result({configOptions:options()});
 }
 if(method==='session/prompt'){
 require('node:fs').writeFileSync('submitted','yes');
 if(params.sessionId!=='original'||globalThis.auto!==false||globalThis.access!=='go')process.exit(3);
 globalThis.access='plan';
 for(const sessionId of ['foreign','original'])send({method:'session/update',params:{sessionId,update:{sessionUpdate:'config_option_update',configOptions:options()}}});
 result({stopReason:'end_turn'});
 }`,
  );
  const available = await transport!.listConfigOptions!(cwd);
  expect(available).toMatchObject([
    {
      id: 'access',
      label: 'Access',
      options: [{ id: 'plan' }, { id: 'go', group: 'Built-in', description: 'Can edit' }],
    },
    { id: 'auto', currentValue: true },
  ]);
  expect(await transport!.listConfigOptions!(cwd, 'original')).toEqual(available);
  expect(await readdir(cwd)).not.toContain('submitted');
  const events: AgentTransportEvent[] = [];
  await transport!.send(
    {
      ...context,
      platformSessionId: 'original',
      configValues: [
        { id: 'access', value: 'go' },
        { id: 'auto', value: false },
      ],
    },
    'hello',
    (event) => events.push(event),
  );
  expect(events.filter((event) => event.type === 'session-config')).toMatchObject([
    {
      values: [
        { id: 'access', value: 'go', label: 'Agent' },
        { id: 'auto', value: false },
      ],
    },
    {
      values: [
        { id: 'access', value: 'plan', label: 'Plan' },
        { id: 'auto', value: false },
      ],
    },
  ]);
  expect(events.at(-1)).toEqual({ type: 'terminal', status: 'completed' });
});

it('uses legacy ACP modes with model changes and tracks current_mode_update', async () => {
  const { context, cwd, transport } = await peer(
    'gemini',
    `
 const result=result=>send({id,result});
 const model=currentValue=>({id:'llm',type:'select',category:'model',options:[{value:'x'},{value:'y'}],currentValue});
 if(method==='initialize')result({protocolVersion:1,agentCapabilities:{}});
 if(method==='session/new')result({sessionId:'a',configOptions:[model('x')],modes:{currentModeId:'plan',availableModes:[{id:'plan',name:'Plan'},{id:'edit',name:'Edit'}]}});
 if(method==='session/set_config_option'&&params.configId==='llm')result({configOptions:[model(params.value)]});
 if(method==='session/set_mode'&&params.sessionId==='a'&&params.modeId==='edit'){globalThis.edit=true;result({})}
 if(method==='session/prompt'&&globalThis.edit){
 send({method:'session/update',params:{sessionId:'a',update:{sessionUpdate:'current_mode_update',currentModeId:'plan'}}});
 result({stopReason:'end_turn'});
 }`,
  );
  expect(await transport!.listConfigOptions!(cwd)).toMatchObject([
    { id: 'mode', currentValue: 'plan' },
  ]);
  const events: AgentTransportEvent[] = [];
  await transport!.send(
    { ...context, model: 'y', configValues: [{ id: 'mode', value: 'edit' }] },
    'hello',
    (event) => events.push(event),
  );
  expect(events.filter((event) => event.type === 'session-config')).toMatchObject([
    { values: [{ value: 'edit' }] },
    { values: [{ value: 'plan' }] },
  ]);
  expect(events.at(-1)).toEqual({ type: 'terminal', status: 'completed' });
});

it('never prompts when a native option is missing, invalid or not confirmed', async () => {
  const { context, cwd, transport } = await peer(
    'gemini',
    `
 const result=result=>send({id,result});
 const configOptions=[{id:'access',type:'select',currentValue:'plan',options:[{value:'plan'},{value:'agent'}]}];
 if(method==='initialize')result({protocolVersion:1,agentCapabilities:{}});
 if(method==='session/new')result({sessionId:'s',configOptions});
 if(method==='session/set_config_option'){
 require('node:fs').writeFileSync('set-'+params.value,'yes');
 result({configOptions});
 }
 if(method==='session/prompt'){require('node:fs').writeFileSync('submitted','yes');result({stopReason:'end_turn'})}`,
  );
  for (const option of [
    { id: 'other', value: 'x' },
    { id: 'access', value: 'yolo' },
    { id: 'access', value: 'agent' },
  ]) {
    const events: AgentTransportEvent[] = [];
    await transport!.send({ ...context, configValues: [option] }, 'hello', (event) =>
      events.push(event),
    );
    expect(events.at(-1)).toMatchObject({ type: 'terminal', status: 'failed' });
  }
  expect(
    (await readdir(cwd)).filter((file) => file.startsWith('set-') || file === 'submitted'),
  ).toEqual(['set-agent']);
});

it('limits explicit ACP full access to allow_once for this session and prompt', async () => {
  const { details, context, transport } = await peer(
    'gemini',
    `
   const ok=result=>send({jsonrpc:'2.0',id,result});
   if(method==='initialize')ok({protocolVersion:1,agentCapabilities:{promptCapabilities:{image:true}}});
   if(method==='session/new')ok({sessionId:'mine'});
   if(method==='session/prompt'){
     globalThis.prompt=id;
     if(params.prompt[1]?.mimeType!=='image/png'||params.prompt[1].data!=='AAAA') process.exit(8);
     const once={kind:'allow_once',optionId:'one'};
     const always={kind:'allow_always',optionId:'forever'};
     for(const [id,sessionId,options] of [[500,'mine',[always,once]],[501,'mine',[always]],[502,'other',[once]]])
       send({id,method:'session/request_permission',params:{sessionId,options}});
   }
   if(id===500||id===501||id===502){
     send({method:'session/update',params:{sessionId:'mine',update:{sessionUpdate:'agent_message_chunk',content:{type:'text',text:frame.result?.outcome?.optionId||frame.result?.outcome?.outcome||'refused'}}}});
     if(id===502)send({id:globalThis.prompt,result:{stopReason:'end_turn'}});
   }
  `,
    true,
  );
  expect(details.executionScopes).toEqual(['platform', 'full-access']);
  for (const scope of ['platform', 'full-access'] as const) {
    const results: string[] = [];
    expect(transport!.supportsImages).toBe(true);
    await transport!.send(
      {
        ...context,
        images: ['data:image/png;base64,AAAA'],
        binding: { ...context.binding, executionScope: scope },
      },
      'test',
      (event) => {
        if (event.type === 'message') results.push(event.text);
      },
    );
    expect(results).toEqual([scope === 'platform' ? 'cancelled' : 'one', 'cancelled', 'refused']);
  }
});

it('reports an ACP authentication failure without retrying the prompt', async () => {
  const { context, transport } = await peer(
    'gemini',
    `
    if(method==='initialize')send({id,result:{protocolVersion:1,agentCapabilities:{}}});
    if(method==='session/new')send({id,result:{sessionId:'one'}});
    if(method==='session/prompt')send({id,error:{code:-32000,message:'login required'}});
  `,
  );
  const events: AgentTransportEvent[] = [];
  await transport!.send(context, 'hello', (e) => events.push(e));
  expect(events.filter((e) => e.type === 'terminal')).toMatchObject([
    { status: 'failed', reason: 'needs-login' },
  ]);
});

it('forwards public ACP content, plan, commands and permission choices only for the live session', async () => {
  const { context, transport } = await peer(
    'gemini',
    `
 const update=u=>send({method:'session/update',params:{sessionId:'mine',update:u}});
 if(method==='initialize')send({id,result:{protocolVersion:1,agentCapabilities:{}}});
 if(method==='session/new'){
 update({sessionUpdate:'available_commands_update',availableCommands:[{name:'review',description:'review code',input:{hint:'file'}}]});
 send({id,result:{sessionId:'mine'}});
 }
 if(method==='session/prompt'){
 global.prompt=id;
 update({sessionUpdate:'plan',entries:[{content:'read file',status:'in_progress'}]});
 update({sessionUpdate:'agent_message_chunk',content:{type:'text',text:'start'}});
 update({sessionUpdate:'agent_thought_chunk',content:{type:'text',text:'private'}});
 update({sessionUpdate:'tool_call',toolCallId:'Q',kind:'edit',status:'pending',title:'Edit',rawInput:{path:'app.ts',token:'sensitive',headers:{Authorization:'sensitive'},clientSecret:'sensitive',accessToken:'sensitive',env:{SERVICE_API_KEY:'sensitive'}},locations:[{path:'app.ts',line:9}]});
 send({id:908,method:'session/request_permission',params:{sessionId:'mine',toolCall:{toolCallId:'Q',title:'Edit app.ts'},options:[{optionId:'yes',kind:'allow_once',name:'Just now'},{optionId:'always',kind:'allow_always',name:'Remember'},{optionId:'no',kind:'reject_once',name:'No'}]}});
 }
 if(id===908){
 if(frame.result.outcome.optionId!=='yes')process.exit(11);
 update({sessionUpdate:'tool_call_update',toolCallId:'Q',status:'completed',content:[{type:'diff',path:'app.ts',oldText:'first',newText:'second'},{type:'content',content:{type:'text',text:'edited'}}],rawOutput:{exitCode:0}});
 update({sessionUpdate:'tool_call_update',toolCallId:'Q',rawOutput:'ok'});
 update({sessionUpdate:'agent_message_chunk',content:{type:'image',mimeType:'image/png',data:'AAAA'}});
 update({sessionUpdate:'agent_message_chunk',content:{type:'resource',resource:{uri:'file:///doc.txt',text:'note'}}});
 update({sessionUpdate:'agent_message_chunk',content:{type:'text',text:'done'}});
 send({id:global.prompt,result:{stopReason:'end_turn'}});
 }
 `,
    false,
    true,
  );
  const events: AgentTransportEvent[] = [];
  await transport!.send(context, 'work', (event) => {
    events.push(event);
    if (event.type === 'interaction') void transport!.reply!(context, event.request.id, 'yes');
  });
  expect(events).toContainEqual(
    expect.objectContaining({
      type: 'commands',
      commands: [{ name: 'review', description: 'review code', hint: 'file' }],
    }),
  );
  expect(events).toContainEqual(
    expect.objectContaining({
      type: 'plan',
      entries: [expect.objectContaining({ content: 'read file', status: 'in_progress' })],
    }),
  );
  expect(events.find((e) => e.type === 'interaction')).toMatchObject({
    request: { options: [{ id: 'yes' }, { id: 'always', persistent: true }, { id: 'no' }] },
  });
  expect(events.filter((e) => e.type === 'tool')).toMatchObject([
    { pending: true, locations: [{ path: 'app.ts', line: 9 }] },
    {
      status: 'completed',
      detail: 'edited',
      changes: [{ path: 'app.ts', oldText: 'first', newText: 'second' }],
      exitCode: 0,
    },
    { status: 'completed', output: 'ok' },
  ]);
  expect(events.filter((e) => e.type === 'resource')).toMatchObject([
    { resource: { image: 'data:image/png;base64,AAAA' } },
    { resource: { text: 'note' } },
  ]);
  expect(JSON.stringify(events)).not.toMatch(/sensitive|private/);
  expect(events.at(-1)).toMatchObject({ status: 'completed' });
  await expect(transport!.reply!(context, 'acp:908', 'yes')).rejects.toThrow();
});

it('cancels pending ACP permission requests on stop and ignores other sessions', async () => {
  const { context, transport } = await peer(
    'gemini',
    `
    if(method==='initialize')send({id,result:{protocolVersion:1,agentCapabilities:{}}});
    if(method==='session/new')send({id,result:{sessionId:'live'}});
    if(method==='session/prompt'){
      global.prompt=id;
      for(const sessionId of ['foreign','live'])send({id:sessionId,method:'session/request_permission',params:{sessionId,toolCall:{toolCallId:'tool',title:'Change'},options:[{optionId:'remember',name:'Remember',kind:'allow_always'}]}});
    }
    if(id==='foreign'||id==='live'){
      if(id==='foreign'?frame.error?.code!==-32601:frame.result?.outcome?.outcome!=='cancelled')process.exit(15);
      global[id]=true;
    }
    if(method==='session/cancel'){
      if(!global.foreign||!global.live||params.sessionId!=='live')process.exit(16);
      send({id:global.prompt,result:{stopReason:'cancelled'}});
    }
  `,
    false,
    true,
  );
  const events: AgentTransportEvent[] = [];
  let stop: Promise<void> | undefined;
  await transport!.send(context, 'stop me', (event) => {
    events.push(event);
    if (event.type === 'interaction') stop = transport!.stop!(context);
  });
  await stop;
  expect(events.filter((e) => e.type === 'interaction')).toMatchObject([
    { request: { id: 'acp:"live"' } },
  ]);
  expect(events.at(-1)).toEqual({ type: 'terminal', status: 'stopped' });
});

it('uses Claude streaming control messages, read-only tools and original session without duplicate text', async () => {
  const { context, transport, details, cwd } = await peer(
    'claude',
    `
 if(!args.includes('--strict-mcp-config')||!args.includes('Read,Glob,Grep')||!args.includes('dontAsk'))process.exit(8);
 if(type==='control_request')send({type:'control_response',response:{subtype:'success',request_id:frame.request_id,response:{models:[{value:'m',displayName:'M',supportedEffortLevels:['high']}]}}});
 if(type==='user'){
 if(!args.includes('--resume=original')||!args.includes('--model=m')||!args.includes('--effort=high'))process.exit(7);
 const session_id='original';
 send({type:'system',subtype:'init',session_id});
 send({type:'stream_event',session_id,event:{type:'content_block_delta',delta:{type:'text_delta',text:'once'}}});
 send({type:'assistant',session_id,message:{content:[{type:'text',text:'once'}]}});
 send({type:'result',session_id,subtype:'success',is_error:false,result:'once'});
 }
 `,
  );
  expect(details.executionScopes).toEqual(['read-only']);
  expect(await transport!.listModels!(cwd)).toEqual([
    { id: 'm', label: 'M', supportedReasoningEfforts: ['high'] },
  ]);
  const events: AgentTransportEvent[] = [];
  await transport!.send(
    { ...context, model: 'm', reasoningEffort: 'high', platformSessionId: 'original' },
    'hello',
    (e) => events.push(e),
  );
  expect(events.filter((e) => e.type === 'message')).toMatchObject([{ text: 'once' }]);
  expect(events.at(-1)).toEqual({ type: 'terminal', status: 'completed' });
});

it('uses only an explicit ZCode plan result for single-turn answers', async () => {
  const { transport, context } = await peer('zcode', '');
  expect(transport?.supportsFollowUp).toBeFalsy();
  const events: AgentTransportEvent[] = [];
  await transport!.send(context, 'hello', (e) => events.push(e));
  expect(events).toMatchObject([
    { type: 'message', text: 'final' },
    { type: 'terminal', status: 'completed' },
  ]);
});

it('waits for an attributed Oh My Pi abort result before marking a chat stopped', async () => {
  const { transport, context } = await peer(
    'oh-my-pi',
    pi +
      `
 if(type==='prompt'){
 globalThis.promptId=id;reply({agentInvoked:true});
 send({type:'message_update',assistantMessageEvent:{type:'text_delta',delta:'working'}});
 }
 if(type==='abort'){
 reply({});
 send({type:'prompt_result',id:globalThis.promptId,status:'aborted',sessionSettled:true});
 }
 `,
  );
  const ready = Promise.withResolvers<void>();
  const events: AgentTransportEvent[] = [];
  const turn = transport!.send(context, 'stop', (e) => {
    events.push(e);
    if (e.type === 'message') ready.resolve();
  });
  await ready.promise;
  await transport!.stop!(context);
  await turn;
  expect(events.at(-1)).toEqual({ type: 'terminal', status: 'stopped' });
});
