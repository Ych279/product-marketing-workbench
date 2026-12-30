import { randomUUID } from 'node:crypto';
import { loadWorkbenchConfig } from './config.mjs';
import { isAiConfigured, requestPlate } from './ai.mjs';
import { revision } from './studio/review.mjs';
import { openInbox, loadPlates, closeInbox, decodePlate } from './mcp/scene-io.mjs';
import { no } from '../workflows/kb-manager/store.mjs';

// Only these public environment words enter a generator prompt. Product text,
// photo IDs, private user instructions and model output never enter it.
export const choices={
  space:['小会议室','董事会议室','培训教室','学术报告厅','演讲厅','礼堂','剧院舞台','演播厅','录音棚','音乐排练室','多功能厅','家庭影音室','客厅','卧室','厨房','餐厅','书房','办公室','共享办公区','阅读区','商场','展厅','酒店大堂','咖啡馆','工坊','仓库','体育馆','露台','户外庭院','花园','露营地','海边','林间','摄影棚','建筑空间','浴室','玄关','健身房','儿童房','校园','艺术空间','实验室','瑜伽室','更衣室'],
  light:['柔和晨光','明亮日光','暖色侧光','冷色侧光','黄昏窗光','低调轮廓光','柔和顶光','舞台聚光'],
  surface:['胡桃木桌面','浅橡木桌面','哑光石台','白色展台','深色展台','磨砂金属台面','水泥地面','浅色地板','木地板','深色地面','浅色墙面','平整草地','亚麻织物台面'],
};
export function sceneAdvice(budget) {
  return budget ? '优先为使用场景选择 scene="generate"，另传 setting 对象，为 space、light、surface 各选一个原词。按用途、大小、承托面和叙事选择不同环境，最多 '+budget+' 张，每张独立生成，不能重复同一组设置。白底跳过。可选词 '+JSON.stringify(choices) :
    '本次不生成新场景，禁止 generate 和 setting。';
}
export function validateSetting(screen) {
  if(screen.scene!=='generate') {
    if(screen.setting!==undefined) no('只有新生成的场景可以指定环境。');
    return {};
  }
  const s=screen.setting;
  if(!s || Object.keys(s).length!==3 || !Object.keys(choices).every(k=>choices[k].includes(s[k]))) no('请从可选环境、光线和承托面中分别选择一项。');
  return {setting:{space:s.space,light:s.light,surface:s.surface}};
}
export function sceneJobs(choice,source) {
  const jobs=[];
  if(choice.reuse) return jobs;
  const seen=new Set();
  const append=(s,kind,index)=>{
    if(s?.scene!=='generate') return;
    if(s.layout==='white' || kind==='main'&&index===4) no('白底图禁止生图。');
    const {space,light,surface}=validateSetting(s).setting;
    const signature=[space,light,surface].join('|');
    if(seen.has(signature)) no('新场景描述重复，请更换光线或空间。');
    seen.add(signature);
    const key=kind+'-'+(index+1);
    const prompt='正方形写实商业摄影空背景，'+space+'，'+light+'。'+
      '正面视角，轻微俯视，水平透视，柔和自然的光影，干净高级，远景轻虚化。'+
      '上方约四成保持低对比、偏暗且无干扰，方便后期叠字。下方三分之一为完整空旷的'+surface+'，横贯画面，'+
      (s.layout==='hero'||s.layout==='flow'?'留出宽阔连续的陈列空间。':'中间留空，中央偏下为视觉焦点。')+
      '仅拍摄空环境。严禁出现人物、商品、设备、电器、屏幕、音响、线材、道具、装饰摆件、文字、标识、水印、图框和拼图。';
    jobs.push({key,filename:key+'.png',prompt,slots:[{part:kind,number:index+1}]});
  };
  if (source.redesign) append(choice.plan.screen,source.redesign.kind,source.redesign.index);
  else if(choice.plan?.visual) for(const kind of ['main','detail']) choice.plan.visual[kind].forEach((s,i)=>append(s,kind,i));
  if(jobs.length>(source.sceneBudget||0)) no('生图数量超出本次选择，请减少新场景。');
  return jobs;
}
export function startStage(rootDir,jobs) {
  return {...openInbox(rootDir),plan:{jobs}};
}
export async function readStage(rootDir,stage,source) {
  const plates=await loadPlates(rootDir,stage);
  return {backgrounds:matchPlates(plates,stage.plan.jobs,source),close:()=>closeInbox(rootDir,stage,plates)};
}
function matchPlates(plates,jobs,source) {
  const used=new Set(source.excluded||[]);
  const backgrounds={};
  for(const [i,plate] of plates.entries()) {
    if (used.has(plate.digest)||used.has(plate.inputDigest)) no('背景与商品原件或其他场景重复，请重新生成。');
    used.add(plate.digest);
    const {part,number}=jobs[i].slots[0];
    backgrounds[part+':'+(number-1)]=plate.bytes;
  }
  return backgrounds;
}

function generator(rootDir) {
  const config=loadWorkbenchConfig(rootDir).config.ai?.image;
  if (!isAiConfigured(config)) no('请配置场景生图模型，或将新场景数设为不生成。');
  const endpoint=new URL(config.baseUrl?.trim()||'https://generativelanguage.googleapis.com').origin;
  const key=config.apiKey.trim();
  if (config.model.trim()===key || key.length>=6 && [endpoint,config.model].some(s=>s.includes(key))) no('请检查生图模型名称和地址。');
  return {config,endpoint,model:config.model,binding:revision(JSON.stringify(config))};
}

// Separate one-use approval for the actual prompts and exact image count.
export function sceneApproval(rootDir,fetchImpl) {
  const waiting=new Map();
  function preview(source,choice) {
    const jobs=sceneJobs(choice,source);
    if(!jobs.length) return null;
    const {endpoint,model,binding}=generator(rootDir);
    const token=randomUUID();
    for(const [id,item] of waiting) if(item.until<Date.now()) waiting.delete(id);
    if(waiting.size>=8) waiting.delete(waiting.keys().next().value);
    waiting.set(token,{source,choice,jobs,binding,until:Date.now()+300000});
    return {status:'awaiting_scenes',token,model,endpoint,jobs};
  }
  async function generate(body,verify) {
    const entry=waiting.get(body.token);
    waiting.delete(body.token);
    if(!entry || entry.until<=Date.now() || body.confirmed!==true || entry.source.outputId!==body.outputId) no('请重新预览并确认本次生图。');
    const {source,choice,jobs,binding}=entry;
    const check=()=>{
      const current=generator(rootDir);
      if(binding!==current.binding) no('生图配置已变化，请重新预览。');
      return current.config;
    };
    await verify(source);
    check();
    const plates=[];
    for(const job of jobs) {
      const bytes=await requestPlate(check(),job.prompt,fetchImpl);
      plates.push(await decodePlate(bytes,job));
    }
    await verify(source);
    return {source,choice,backgrounds:matchPlates(plates,jobs,source)};
  }
  return {preview,generate,clear:()=>waiting.clear()};
}
