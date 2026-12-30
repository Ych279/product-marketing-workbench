// External clients generate scenery only. Never interpolate product data into a
// generator prompt. These fixed use cases are hints, not product specifications.
const uses = {
  stage: ['演出舞台', /舞台|剧院|音乐厅|演出|演唱会|演艺|live.?house/i,
    '空旷的专业演出舞台，深色木地板、远处虚化的观众席与幕布，暖琥珀轮廓光与少量蓝色光斑'],
  outdoor: ['户外活动', /户外|露营|营地|广场|草地|野餐|公园/i,
    '晴天傍晚的户外活动草坪，远处树影与虚化的暖色串灯，平整干燥的木平台，自然逆光'],
  meeting: ['会议演讲', /会议|演讲|报告厅|会场|政企|商务|conference/i,
    '现代会议室，远处虚化的座椅，木质吸音墙和柔和侧窗光，近景为空会议桌，浅木桌面横贯画面下方约四成'],
  classroom: ['教学培训', /教室|教学|学校|授课|校园|培训|课堂/i,
    '现代明亮教室，远处虚化的课桌椅，日光透过百叶，前方整洁开放'],
  karaoke: ['KTV 娱乐', /KTV|卡拉.?OK|包房|包厢|欢唱|练歌/i,
    '精致的娱乐包厢，暗色软包墙面和远景沙发，紫蓝色氛围光，整洁空旷的前景'],
  home: ['家庭影音', /家庭|家用|影院|客厅|居家|家居|影音室/i,
    '舒适的现代家庭影音空间，木饰面和虚焦沙发，傍晚暖色侧光，整洁自然'],
  studio: ['录音直播', /直播|录音|播客|配音|录播|监听|混音/i,
    '安静的录音工作室，几何吸音墙面，暖色灯带，深浅层次分明，前景留空'],
  desktop: ['桌面使用', /桌面|书桌|办公|电脑|书房/i,
    '窗边现代书房，整洁宽敞的浅木桌面，背景虚化的书架，自然侧光'],
  retail: ['商业展陈', /商场|商铺|展厅|展览|零售|展陈|门店|橱窗/i,
    '空旷的现代展厅，简约展墙与柔和天光，远景虚化，前景平整洁净'],
  neutral: ['简洁展台', null, '简洁的无缝商业摄影空间，细腻中性材质，柔和侧光和平整的地面'],
};
export const sceneFields = {
  sceneBackgrounds: {type:'string', enum:['auto', ...Object.keys(uses)],
    description:'用户要求生成场景时，根据用途选择场景或传 auto。本机只返回空场景任务，须由外部 AI 自己生图。省略沿用普通流程。'},
  sceneMode: {type:'string',enum:['series','shared'],description:'series 按画面用途生成，配套主图与详情复用。shared 全套共用一张空背景。'},
  keepLayout: {type:'boolean',description:'仅换场景时传 true，保留当前已启用组图中的照片、白底图、文案和顺序。不得同时指定新编排。'},
};

export function recommendScene(source) {
  const match = text => Object.keys(uses).find(k=>uses[k][1]?.test(text));
  const sections=source.spec?.sections || [];
  // Return an enum only. Never forward pasted instructions, raw usage, files or names.
  const evidence = [
    source.brief?.requirements,
    ...sections.filter(s=>s?.type==='spec_sheet').map(s=>s.usage),
    ...(source.facts||[]).filter(f=>/用途|适用场景|应用场景|使用场合/.test(f.name)).map(f=>f.value),
    ...(source.uses||[]),
    source.title,
    ...(source.members||[]).map(m=>m.title),
    ...sections.filter(s=>s?.type==='hero').map(s=>s.description),
  ];
  for (const value of evidence) {
    if (typeof value!=='string') continue;
    const use=match(value);
    if (use) return use;
  }
  return evidence.some(value=>typeof value==='string' && /扩声/.test(value)) ? 'stage' : 'neutral';
}

const views = {
  hero:'品牌主视觉，环境层次分明，重点光源来自画面右后方，远处轻微虚化。',
  live:'真实日常使用环境，视角自然，能清晰辨认空间用途，环境光柔和。',
  focus:'近景镜头，环境大幅虚化成细腻光斑，顶部四分之一留暗部，中央和下方留空。',
  tech:'强调空间线条与材质，用冷暖对比的侧光勾勒远处轮廓，画面克制。',
  shared:'全系列通用背景，顶部和左侧留暗部，中央及右侧开阔，弱化远景细节。',
};

export function planScenes(plan,source,{sceneBackgrounds,sceneMode='series'}) {
  const use=sceneBackgrounds==='auto'?recommendScene(source):sceneBackgrounds;
  const [label,description]=uses[use];
  const jobs=new Map(), skipped=[];
  for (const part of ['main','detail']) {
    if (plan.target!=='both' && plan.target!==part) continue;
    for (const [index,card] of plan[part].entries()) {
      const slot={part,number:index+1};
      const white=card.scene==='white' || card.kitLayout==='white' || (['grid','free'].includes(card.type) &&
        !card.backgroundImage && /^#fff(?:fff)?$/i.test(card.background) && !card.title && !card.subtitle);
      if (white || !['poster','free','grid'].includes(card.type)) {
        skipped.push({...slot,reason:white?'白底图':card.type==='section'?'原模块':'现成图'});
        continue;
      }
      const key=sceneMode==='shared'?'shared':Object.hasOwn(views,card.scene)?card.scene:
        card.type==='poster'||!index?'hero':'live';
      if (!jobs.has(key)) {
        const prompt='1:1 正方形商业摄影空背景。'+description+'。'+views[key]+
          '左上留暗部排字，右侧大面积留空，底部有平整的支撑面，光影真实。只画环境。'+
          '禁止出现人、商品、音箱、话筒、屏幕、设备、配件、电线、包装、文字、数字、Logo、水印或边框。';
        jobs.set(key,{key,filename:key+'.png',prompt,slots:[]});
      }
      jobs.get(key).slots.push(slot);
    }
  }
  return {use,label,mode:sceneMode,jobs:[...jobs.values()],skipped};
}

export const sceneFilePattern = /^pmw-scene-[a-f0-9]{64}\.jpg$/i;
