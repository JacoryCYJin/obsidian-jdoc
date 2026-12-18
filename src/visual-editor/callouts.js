const { Node, mergeAttributes } = require('@tiptap/core');
const { TextSelection } = require('@tiptap/pm/state');
const { setIcon } = require('obsidian');

const PALETTE = [
  ['灰色', 'light-gray', '#f1f1f3', '#aeb3b9'],
  ['蓝色', 'light-blue', '#ebeef8', '#8ca1d7'],
  ['绿色', 'light-green', '#ecf3f2', '#95bdb7'],
  ['橙色', 'light-orange', '#fcf3ee', '#eebc9e'],
  ['黄色', 'light-yellow', '#fbf6ec', '#e6ce95'],
  ['紫色', 'light-purple', '#f2effa', '#b5a7e4'],
  ['红色', 'light-red', '#fbf0ef', '#e6a8a5'],
];
const ICON_CATEGORIES = [
  ['status', '提示', 'triangle-alert'],
  ['study', '学习', 'book-open'],
  ['mark', '标记', 'pin'],
  ['tool', '工具', 'settings'],
];
const ICONS = [
  ['info', '信息 info', 'status'], ['triangle-alert', '注意 warning', 'status'], ['circle-alert', '警示 alert', 'status'],
  ['circle-check', '完成 check', 'status'], ['circle-x', '错误 close', 'status'], ['circle-help', '疑问 help', 'status'],
  ['lightbulb', '想法 idea', 'status'], ['flame', '重点火热 flame', 'status'], ['sparkles', '灵感 sparkles', 'status'],
  ['zap', '速记闪电 zap', 'status'], ['shield-check', '安全核验 shield', 'status'], ['ban', '禁止 ban', 'status'],
  ['book-open', '阅读课本 book', 'study'], ['book', '书籍 book', 'study'], ['bookmark', '收藏 bookmark', 'study'],
  ['graduation-cap', '学习考试 exam', 'study'], ['pencil', '编辑 pencil', 'study'], ['square-pen', '笔记 note', 'study'],
  ['notebook', '笔记本 notebook', 'study'], ['file-text', '文档 file', 'study'], ['clipboard-list', '清单 list', 'study'],
  ['list-checks', '任务核对 todo', 'study'], ['quote', '引用 quote', 'study'], ['highlighter', '高亮 highlight', 'study'],
  ['pin', '置顶重点 pin', 'mark'], ['star', '星标 star', 'mark'], ['flag', '标记旗帜 flag', 'mark'],
  ['tag', '标签 tag', 'mark'], ['heart', '喜欢 heart', 'mark'], ['target', '目标 target', 'mark'],
  ['compass', '导航指南 compass', 'mark'], ['map-pin', '定位 location', 'mark'], ['link', '链接 link', 'mark'],
  ['paperclip', '附件 attach', 'mark'], ['hash', '编号 hash', 'mark'], ['award', '荣誉奖励 award', 'mark'],
  ['headphones', '听力音频 audio', 'tool'], ['volume-2', '朗读声音 volume', 'tool'], ['message-square', '讨论评论 comment', 'tool'],
  ['clock', '时间计时 clock', 'tool'], ['calendar', '日程日期 date', 'tool'], ['search', '搜索查找 search', 'tool'],
  ['settings', '设置配置 settings', 'tool'], ['code', '代码 code', 'tool'], ['terminal', '终端命令 terminal', 'tool'],
  ['calculator', '计算数学 calc', 'tool'], ['bar-chart-2', '图表统计 chart', 'tool'], ['layers', '结构分层 layers', 'tool'],
];
const EMOJI_CATEGORIES = [
  ['common', '常用', 'star'],
  ['face', '表情', 'smile'],
  ['hand', '手势', 'hand'],
  ['study', '学习', 'book-open'],
  ['symbol', '符号', 'hash'],
  ['nature', '自然', 'sun'],
  ['object', '物品', 'clock'],
];
const displayName = keywords => String(keywords || '').split(/\s+/)[0] || '';
const EMOJIS = [
  // common (常用)
  ['💡', '想法 灵感 灯泡 idea', 'common'], ['ℹ️', '信息 说明 info', 'common'], ['📌', '重点 置顶 图钉 pin', 'common'], ['🎧', '听力 耳机 audio', 'common'],
  ['✅', '完成 对勾 check', 'common'], ['⚠️', '注意 警告 warning', 'common'], ['📝', '笔记 备忘 note', 'common'], ['🔖', '收藏 书签 bookmark', 'common'],
  ['⭐', '星标 星星 star', 'common'], ['❗', '重要 感叹号 important', 'common'], ['❓', '问题 问号 question', 'common'], ['💬', '讨论 评论 chat', 'common'],
  ['📚', '阅读 书本 books', 'common'], ['🎯', '目标 靶心 target', 'common'], ['🧠', '思考 大脑 brain', 'common'], ['🔥', '热门 重点 火热 fire', 'common'],
  ['✨', '灵感 闪亮 sparkles', 'common'], ['🚀', '启动 冲刺 rocket', 'common'], ['🎉', '庆祝 礼花 party', 'common'], ['👀', '观察 看 eyes', 'common'],
  ['❤️', '红心 喜欢 heart', 'common'], ['💙', '蓝心 heart', 'common'], ['💚', '绿心 heart', 'common'], ['💛', '黄心 heart', 'common'],
  ['💜', '紫心 heart', 'common'], ['🧡', '橙心 heart', 'common'], ['🤍', '白心 heart', 'common'], ['🖤', '黑心 heart', 'common'],
  // face (表情)
  ['😀', '微笑 笑脸 smile', 'face'], ['😃', '开心 大笑 grin', 'face'], ['😄', '开心 笑 happy', 'face'], ['😁', '露齿笑 beam', 'face'],
  ['😆', '大笑 laugh', 'face'], ['😅', '苦笑 汗 sweat', 'face'], ['🤣', '笑翻 rofl', 'face'], ['😂', '笑哭 joy', 'face'],
  ['🙂', '微微笑 slight', 'face'], ['😉', '眨眼 wink', 'face'], ['😊', '害羞 开心 blush', 'face'], ['😇', '天使 angel', 'face'],
  ['🥰', '喜爱 爱心 smile', 'face'], ['😍', '喜欢 花痴 love', 'face'], ['🤩', '星星眼 star', 'face'], ['😘', '飞吻 kiss', 'face'],
  ['😋', '美味 yummy', 'face'], ['😛', '吐舌 tongue', 'face'], ['😜', '调皮 wink', 'face'], ['🤪', '滑稽 zany', 'face'],
  ['🤑', '发财 money', 'face'], ['🤗', '抱抱 hug', 'face'], ['🤭', '偷笑 giggle', 'face'], ['🤫', '嘘 安静 shush', 'face'],
  ['🤔', '考虑 思考 think', 'face'], ['🤐', '闭嘴 zipper', 'face'], ['🤨', '挑眉 怀疑 eyebrow', 'face'], ['😐', '面无表情 neutral', 'face'],
  ['😑', '无语 expressionless', 'face'], ['😶', '沉默 silent', 'face'], ['😏', '得意 smirk', 'face'], ['😒', '不爽 unamused', 'face'],
  ['🙄', '翻白眼 eyeroll', 'face'], ['😬', '尴尬 grimace', 'face'], ['😌', '安心 relieved', 'face'], ['😔', '失落 pensive', 'face'],
  ['😪', '犯困 sleepy', 'face'], ['😴', '困倦 睡觉 sleep', 'face'], ['😷', '口罩 mask', 'face'], ['🤒', '发烧 thermometer', 'face'],
  ['🤕', '受伤 bandage', 'face'], ['😵', '晕眩 dizzy', 'face'], ['🤯', '震惊 脑洞 explode', 'face'], ['🤠', '牛仔 cowboy', 'face'],
  ['🥳', '派对 庆祝 party', 'face'], ['😎', '酷 墨镜 cool', 'face'], ['🤓', '学霸 眼镜 nerd', 'face'], ['🧐', '审视 单片镜 monocle', 'face'],
  ['😕', '困惑 confused', 'face'], ['😟', '担心 worried', 'face'], ['😮', '惊讶 open', 'face'], ['😯', '惊呆 hushed', 'face'],
  ['😲', '震惊 astonished', 'face'], ['😳', '脸红 flushed', 'face'], ['🥺', '恳求 委屈 pleading', 'face'], ['😦', '吃惊 frowning', 'face'],
  ['😨', '害怕 fearful', 'face'], ['😰', '焦虑 cold sweat', 'face'], ['😥', '伤心 disappointed', 'face'], ['😢', '流泪 cry', 'face'],
  ['😭', '哭泣 大哭 sob', 'face'], ['😱', '尖叫 惊恐 scream', 'face'], ['😖', '难受 confounded', 'face'], ['😣', '坚持 persevere', 'face'],
  ['😞', '失望 disappointed', 'face'], ['😓', '流汗 downcast', 'face'], ['😩', '疲惫 weary', 'face'], ['😫', '累瘫 tired', 'face'],
  ['😤', '生气 傲娇 triumph', 'face'], ['😡', '生气 愤怒 angry', 'face'], ['😠', '恼怒 mad', 'face'], ['🤬', '暴躁 cursing', 'face'],
  ['😈', '恶魔 devil', 'face'], ['💀', '骷髅 skull', 'face'], ['🤖', '机器人 robot', 'face'], ['👻', '幽灵 ghost', 'face'],
  // hand (手势)
  ['👍', '赞 点赞 thumbs up', 'hand'], ['👎', '踩 反对 thumbs down', 'hand'], ['👏', '鼓掌 clap', 'hand'], ['🙌', '举手 欢呼 raise', 'hand'],
  ['👐', '摊手 open hands', 'hand'], ['🤲', '捧手 palms', 'hand'], ['🤝', '合作 握手 handshake', 'hand'], ['🙏', '拜托 感谢 pray', 'hand'],
  ['✌️', '胜利 耶 victory', 'hand'], ['🤞', '祈祷 好运 crossed', 'hand'], ['🤟', '爱你 love', 'hand'], ['🤘', '摇滚 rock', 'hand'],
  ['👌', '好的 ok', 'hand'], ['🤌', '捏手 pinched', 'hand'], ['🤏', '一点点 pinch', 'hand'], ['👈', '向左 left', 'hand'],
  ['👉', '向右 right', 'hand'], ['👆', '向上 up', 'hand'], ['👇', '向下 down', 'hand'], ['☝️', '第一 注意 index', 'hand'],
  ['✋', '举手 停止 stop', 'hand'], ['🤚', '手背 raised', 'hand'], ['🖐️', '五指 hand', 'hand'], ['👋', '挥手 再见 wave', 'hand'],
  ['🤙', '打电话 call', 'hand'], ['💪', '加油 力量 muscle', 'hand'], ['✍️', '书写 写字 writing', 'hand'], ['🫶', '比心 heart hands', 'hand'],
  // study (学习与办公)
  ['📖', '翻开书 阅读 open book', 'study'], ['📕', '红书 textbook', 'study'], ['📗', '绿书 book', 'study'], ['📘', '蓝书 book', 'study'],
  ['📙', '橙书 book', 'study'], ['📓', '笔记本 notebook', 'study'], ['📒', '账本 ledger', 'study'], ['📃', '试卷 文件 page', 'study'],
  ['📄', '文档 document', 'study'], ['📑', '标签页 tabs', 'study'], ['✏️', '铅笔 修改 pencil', 'study'], ['✒️', '钢笔 pen', 'study'],
  ['🖊️', '圆珠笔 pen', 'study'], ['🖋️', '钢笔 fountain', 'study'], ['🖌️', '画笔 brush', 'study'], ['🖍️', '蜡笔 crayon', 'study'],
  ['📐', '三角尺 几何 ruler', 'study'], ['📏', '直尺 测量 ruler', 'study'], ['🧮', '算盘 计算 abacus', 'study'], ['🔬', '显微镜 实验 microscope', 'study'],
  ['🔭', '望远镜 telescope', 'study'], ['🧪', '试管 化学 test tube', 'study'], ['🎓', '毕业 学士帽 graduate', 'study'], ['🏫', '学校 school', 'study'],
  ['💻', '电脑 编程 laptop', 'study'], ['🖥️', '桌面 电脑 desktop', 'study'], ['⌨️', '键盘 keyboard', 'study'], ['📊', '柱状图 统计 chart', 'study'],
  ['📈', '上升 趋势 graph', 'study'], ['📉', '下降 趋势 chart', 'study'], ['📋', '剪贴板 清单 clipboard', 'study'], ['📅', '日历 日程 calendar', 'study'],
  ['📆', '撕历 schedule', 'study'], ['🗂️', '文件夹 分类 folder', 'study'], ['📁', '目录 folder', 'study'], ['📂', '打开目录 folder', 'study'],
  ['🔍', '放大镜 搜索 search', 'study'], ['🔎', '查找 zoom', 'study'], ['📎', '回形针 附件 paperclip', 'study'], ['✂️', '剪刀 scissors', 'study'],
  // symbol (符号与标记)
  ['❌', '错误 叉号 cross', 'symbol'], ['⭕', '圆圈 正确 circle', 'symbol'], ['❎', '否定 cross', 'symbol'], ['➕', '加号 plus', 'symbol'],
  ['➖', '减号 minus', 'symbol'], ['✖️', '乘号 multiply', 'symbol'], ['➗', '除号 divide', 'symbol'], ['💯', '满分 100', 'symbol'],
  ['‼️', '双感叹号 bangbang', 'symbol'], ['⁉️', '惊问 interrobang', 'symbol'], ['❔', '白问号 question', 'symbol'], ['❕', '白叹号 exclamation', 'symbol'],
  ['🚫', '禁止 prohibited', 'symbol'], ['⛔', '禁行 no entry', 'symbol'], ['🛑', '停止 stop', 'symbol'], ['⚡', '闪电 快速 bolt', 'symbol'],
  ['🔔', '铃铛 提醒 bell', 'symbol'], ['🔕', '静音 muted', 'symbol'], ['📣', '喇叭 公告 megaphone', 'symbol'], ['📢', '广播 loudspeaker', 'symbol'],
  ['🔴', '红点 red', 'symbol'], ['🟠', '橙点 orange', 'symbol'], ['🟡', '黄点 yellow', 'symbol'], ['🟢', '绿点 green', 'symbol'],
  ['🔵', '蓝点 blue', 'symbol'], ['🟣', '紫点 purple', 'symbol'], ['🟤', '棕点 brown', 'symbol'], ['⚫', '黑点 black', 'symbol'],
  ['⚪', '白点 white', 'symbol'], ['🟥', '红方块 red', 'symbol'], ['🟧', '橙方块 orange', 'symbol'], ['🟨', '黄方块 yellow', 'symbol'],
  ['🟩', '绿方块 green', 'symbol'], ['🟦', '蓝方块 blue', 'symbol'], ['🟪', '紫方块 purple', 'symbol'], ['🔶', '大橙菱形 diamond', 'symbol'],
  ['🔷', '大蓝菱形 diamond', 'symbol'], ['▶️', '播放 下一步 play', 'symbol'], ['⏩', '快进 forward', 'symbol'], ['🔁', '循环 重复 repeat', 'symbol'],
  ['🔄', '刷新 同步 refresh', 'symbol'], ['♾️', '无穷 infinity', 'symbol'], ['✔️', '勾选 check', 'symbol'], ['☑️', '复选框 checkbox', 'symbol'],
  // nature (自然与食物)
  ['☀️', '晴天 太阳 sun', 'nature'], ['🌤️', '多云晴 sun cloud', 'nature'], ['⛅', '多云 cloudy', 'nature'], ['🌧️', '下雨 rain', 'nature'],
  ['⛈️', '雷雨 storm', 'nature'], ['❄️', '雪花 snow', 'nature'], ['🌙', '夜晚 月亮 moon', 'nature'], ['🌟', '闪星 glow star', 'nature'],
  ['🌈', '彩虹 rainbow', 'nature'], ['☁️', '云朵 cloud', 'nature'], ['🌊', '海浪 wave', 'nature'], ['🌱', '成长 嫩芽 sprout', 'nature'],
  ['🌿', '草药 叶子 herb', 'nature'], ['🍀', '四叶草 幸运 clover', 'nature'], ['🌲', '树木 森林 tree', 'nature'], ['🌸', '樱花 flower', 'nature'],
  ['🌻', '向日葵 sunflower', 'nature'], ['🌹', '玫瑰 rose', 'nature'], ['☕', '咖啡 coffee', 'nature'], ['🍵', '茶 绿茶 tea', 'nature'],
  ['🥛', '牛奶 milk', 'nature'], ['🍎', '苹果 apple', 'nature'], ['🍊', '橙子 orange', 'nature'], ['🍋', '柠檬 lemon', 'nature'],
  ['🍉', '西瓜 watermelon', 'nature'], ['🍓', '草莓 strawberry', 'nature'], ['🍑', '桃子 peach', 'nature'], ['🍞', '面包 bread', 'nature'],
  // object (物品与生活)
  ['⏰', '闹钟 计时 alarm', 'object'], ['⏱️', '秒表 stopwatch', 'object'], ['⏳', '沙漏 等待 hourglass', 'object'], ['🧭', '指南针 方向 compass', 'object'],
  ['📍', '图钉 定位 pin', 'object'], ['🔑', '钥匙 关键 key', 'object'], ['🗝️', '老钥匙 key', 'object'], ['🔒', '锁定 lock', 'object'],
  ['🔓', '解锁 unlock', 'object'], ['🛡️', '盾牌 保护 shield', 'object'], ['🏆', '奖杯 冠军 trophy', 'object'], ['🥇', '金牌 第一 medal', 'object'],
  ['🥈', '银牌 medal', 'object'], ['🥉', '铜牌 medal', 'object'], ['🎁', '礼物 gift', 'object'], ['🎈', '气球 balloon', 'object'],
  ['🧩', '拼图 模型 puzzle', 'object'], ['🎲', '骰子 概率 dice', 'object'], ['♟️', '棋子 策略 chess', 'object'], ['🎵', '音符 music', 'object'],
  ['🎬', '场记板 视频 clapper', 'object'], ['📷', '相机 拍照 camera', 'object'], ['📺', '电视 tv', 'object'], ['📱', '手机 phone', 'object'],
  ['🔋', '电池 电量 battery', 'object'], ['🔌', '插头 plug', 'object'], ['🛠️', '工具箱 tools', 'object'], ['⚙️', '齿轮 设置 gear', 'object'],
  ['🧲', '磁铁 吸引 magnet', 'object'], ['🧬', 'DNA 结构 dna', 'object'], ['🗺️', '地图 map', 'object'], ['🚩', '红旗 里程碑 flag', 'object'],
];
const FONT_COLORS = [ ['默认', null], ['克莱因蓝', '#002FA7'], ['朱砂红', '#C83E37'], ['落日橙', '#D96B27'], ['赭石黄', '#C89214'], ['松石绿', '#146C5E'], ['鸢尾紫', '#5B3CC4'], ['石墨灰', '#4B5563'] ];
const BORDER_COLORS = [ ['无边框', 'transparent'], ['石墨灰', '#aeb3b9'], ['朱砂红', '#e6a8a5'], ['落日橙', '#eebc9e'], ['赭石黄', '#e6ce95'], ['松石绿', '#95bdb7'], ['克莱因蓝', '#8ca1d7'], ['鸢尾紫', '#b5a7e4'] ];
const FILL_COLORS = [ ['无填充', 'transparent'], ['白色', '#ffffff'], ['淡朱砂红', '#fbf0ef'], ['淡落日橙', '#fcf3ee'], ['淡赭石黄', '#fbf6ec'], ['淡松石绿', '#ecf3f2'], ['淡克莱因蓝', '#ebeef8'], ['淡鸢尾紫', '#f2effa'], ['淡石墨灰', '#f1f1f3'], ['石墨灰', '#dfe0e3'], ['朱砂红', '#f5dcd9'], ['落日橙', '#f8e4d8'], ['赭石黄', '#f5ebd5'], ['松石绿', '#d5e5e2'], ['克莱因蓝', '#d1daf0'], ['鸢尾紫', '#e1dcf4'] ];
const isEmoji = value => /\p{Extended_Pictographic}/u.test(value || '');
function parseHex(value) {
  if (typeof value !== 'string' || !/^#[\da-f]{6}$/i.test(value)) return null;
  return [1, 3, 5].map(index => parseInt(value.slice(index, index + 2), 16));
}
function matchSwatch(color, list) {
  const normalized = typeof color === 'string' ? color.toLowerCase() : '';
  const exact = list.find(([, value]) => value.toLowerCase() === normalized);
  if (exact) return exact[1];
  const target = parseHex(normalized);
  if (!target) return null;
  let best = null, bestDist = Infinity;
  for (const [, value] of list) {
    const rgb = parseHex(value);
    if (!rgb) continue;
    const dist = (rgb[0] - target[0]) ** 2 + (rgb[1] - target[1]) ** 2 + (rgb[2] - target[2]) ** 2;
    if (dist < bestDist) { bestDist = dist; best = value; }
  }
  return best;
}
function defaultBorder(color) {
  if (color === 'transparent') return 'transparent';
  const rgb = value => [1, 3, 5].map(index => parseInt(value.slice(index, index + 2), 16));
  const background = rgb(color), foreground = rgb('#1f2329');
  return '#' + background.map((value, index) => Math.round(value * .86 + foreground[index] * .14).toString(16).padStart(2, '0')).join('');
}
function calloutColors(kind) {
  const imported = kind?.match(/^[\w-]+-import-([\da-f]{6}|transparent)-([\da-f]{6}|transparent)$/);
  if (imported) return [imported[1] === 'transparent' ? 'transparent' : '#' + imported[1], imported[2] === 'transparent' ? 'transparent' : '#' + imported[2]];
  const preset = PALETTE.find(([, key]) => kind === 'jdoc-' + key);
  return preset ? [preset[2], preset[3]] : ['#f1f1f3', '#aeb3b9'];
}
function containerColors(kind) {
  const [fill, border] = calloutColors(kind);
  return [fill, border || defaultBorder(fill)];
}
function containerKind(fill, border) {
  return `jdoc-import-${fill.replace('#', '')}-${border.replace('#', '')}`;
}

const Callout = Node.create({
  name: 'callout', group: 'block', content: 'block+', defining: true, isolating: true,
  addAttributes() { return {
    kind: { default: 'jdoc-light-gray', parseHTML: el => el.getAttribute('data-fe-callout') || 'jdoc-light-gray' },
    icon: { default: 'info', parseHTML: el => el.getAttribute('data-icon') || 'info' },
    iconOrigin: { default: 'default', parseHTML: el => el.getAttribute('data-icon-origin') || 'default' },
    textColor: { default: null, parseHTML: el => el.getAttribute('data-text-color') || null },
    title: { default: '', parseHTML: el => el.getAttribute('data-title') || '' },
  }; },
  parseHTML() { return [{ tag: 'aside[data-fe-callout]' }]; },
  renderHTML({ node, HTMLAttributes }) { return ['aside', mergeAttributes(HTMLAttributes, { 'data-fe-callout': node.attrs.kind, 'data-icon': node.attrs.icon, 'data-text-color': node.attrs.textColor, 'data-title': node.attrs.title }), 0]; },
  addCommands() { return { setCallout: attrs => ({ commands }) => commands.wrapIn(this.name, attrs) }; },
  addNodeView() { return ({ node, editor, getPos }) => {
    const dom = document.createElement('aside'); dom.className = 'fe-rich-callout';
    const controls = dom.appendChild(document.createElement('div')); controls.className = 'fe-rich-callout-controls'; controls.contentEditable = 'false';
    const control = (label, iconName) => {
      const element = controls.appendChild(document.createElement('button')); element.type = 'button'; element.className = 'fe-rich-callout-control clickable-icon'; element.setAttribute('aria-label', label); element.title = label; setIcon(element, iconName);
      element.addEventListener('mousedown', event => event.preventDefault()); return element;
    };
    const color = control('设置高亮块颜色', 'paint-bucket');
    const icon = dom.appendChild(document.createElement('button')); icon.className = 'fe-rich-callout-icon clickable-icon'; icon.type = 'button'; icon.contentEditable = 'false'; icon.setAttribute('aria-label', '更换高亮块表情'); icon.title = '点击更换表情';
    const title = dom.appendChild(document.createElement('input')); title.className = 'fe-rich-callout-title'; title.contentEditable = 'false'; title.setAttribute('aria-label', '高亮块标题');
    const body = dom.appendChild(document.createElement('div')); body.className = 'fe-rich-callout-body';
    let current = node, panel = null;
    const closePanel = () => {
      if (!panel) return;
      panel.removeListeners?.(); panel.remove(); panel = null;
    };
    const openPanel = (anchor, className) => {
      closePanel();
      const element = document.createElement('div'); element.className = `fe-rich-callout-popover ${className}`; element.role = 'dialog';
      document.body.appendChild(element); panel = element;
      const pointerdown = event => { if (!element.contains(event.target) && !anchor.contains(event.target)) closePanel(); };
      const keydown = event => { if (event.key === 'Escape') { closePanel(); anchor.focus(); } };
      const resize = () => closePanel();
      const scroll = event => { if (!element.contains(event.target)) closePanel(); };
      document.addEventListener('pointerdown', pointerdown, true); document.addEventListener('keydown', keydown, true); window.addEventListener('resize', resize); document.addEventListener('scroll', scroll, true);
      element.removeListeners = () => { document.removeEventListener('pointerdown', pointerdown, true); document.removeEventListener('keydown', keydown, true); window.removeEventListener('resize', resize); document.removeEventListener('scroll', scroll, true); };
      return element;
    };
    const placePanel = anchor => {
      const rect = anchor.getBoundingClientRect(), box = panel.getBoundingClientRect();
      const centeredLeft = rect.left + (rect.width - box.width) / 2;
      panel.style.left = `${Math.max(8, Math.min(centeredLeft, window.innerWidth - box.width - 8))}px`;
      panel.style.top = `${Math.max(8, rect.bottom + 8 + box.height <= window.innerHeight ? rect.bottom + 8 : rect.top - box.height - 8)}px`;
    };
    const optionButton = (parent, className, text, label, clickable = true) => {
      const element = document.createElement('button'); element.type = 'button'; element.className = clickable ? `${className} clickable-icon` : className; element.textContent = text; element.setAttribute('aria-label', label); element.title = label;
      element.addEventListener('mousedown', event => event.preventDefault()); parent.appendChild(element); return element;
    };
    const focus = () => { const pos = getPos(); if (typeof pos === 'number') editor.view.dispatch(editor.state.tr.setSelection(TextSelection.near(editor.state.doc.resolve(pos + 1)))); };
    const update = attrs => { const pos = getPos(); if (typeof pos === 'number') editor.view.dispatch(editor.state.tr.setNodeMarkup(pos, undefined, { ...current.attrs, ...attrs })); };
    const choose = attrs => { update(attrs); closePanel(); };
    const showEmoji = () => {
      const element = openPanel(icon, 'fe-rich-emoji-picker'); element.setAttribute('aria-label', '选择图标或表情');
      let mode = isEmoji(current.attrs.icon) ? 'emoji' : 'icon';
      const tabs = document.createElement('div'); tabs.className = 'fe-rich-callout-tabs'; element.appendChild(tabs);
      const tabEmoji = optionButton(tabs, 'fe-rich-callout-tab', 'Emoji', '切换到 Emoji', false);
      const tabIcon = optionButton(tabs, 'fe-rich-callout-tab', '线性图标', '切换到线性图标', false);
      const searchWrap = document.createElement('div'); searchWrap.className = 'fe-rich-callout-search-wrap'; element.appendChild(searchWrap);
      const search = document.createElement('input'); search.type = 'text'; search.className = 'fe-rich-callout-search'; search.setAttribute('aria-label', '搜索图标或表情'); searchWrap.appendChild(search);
      const scrollEl = document.createElement('div'); scrollEl.className = 'fe-rich-callout-scroll'; element.appendChild(scrollEl);
      const footer = document.createElement('div'); footer.className = 'fe-rich-callout-footer'; element.appendChild(footer);
      let navButtons = new Map();
      const setActiveNav = key => {
        for (const [catKey, btn] of navButtons) {
          const active = catKey === key;
          btn.classList.toggle('is-active', active); btn.setAttribute('aria-pressed', String(active));
        }
      };
      const syncNav = () => {
        const sections = Array.from(scrollEl.querySelectorAll('.fe-rich-callout-section'));
        if (!sections.length) return;
        if (scrollEl.scrollHeight > scrollEl.clientHeight && scrollEl.scrollTop + scrollEl.clientHeight >= scrollEl.scrollHeight - 4) {
          setActiveNav(sections[sections.length - 1].getAttribute('data-cat'));
          return;
        }
        let currentCat = sections[0].getAttribute('data-cat');
        const threshold = scrollEl.scrollTop + 20;
        for (const sec of sections) {
          if (sec.offsetTop <= threshold) currentCat = sec.getAttribute('data-cat');
          else break;
        }
        setActiveNav(currentCat);
      };
      const renderFooter = cats => {
        footer.replaceChildren(); navButtons = new Map();
        for (const [catKey, label, iconName] of cats) {
          const btn = optionButton(footer, 'fe-rich-callout-nav', '', label);
          setIcon(btn, iconName);
          btn.addEventListener('click', () => {
            const target = scrollEl.querySelector(`.fe-rich-callout-section[data-cat="${catKey}"]`);
            if (!target) return;
            scrollEl.scrollTop = Math.max(0, target.offsetTop);
            setActiveNav(catKey);
          });
          navButtons.set(catKey, btn);
        }
        syncNav();
      };
      const buildEmojiBtn = (parent, emoji, keywords) => {
        const label = displayName(keywords);
        const option = optionButton(parent, 'fe-rich-callout-emoji', emoji, label);
        const selected = current.attrs.icon === emoji; option.classList.toggle('is-selected', selected); option.setAttribute('aria-pressed', String(selected));
        option.addEventListener('click', () => choose({ icon: emoji, iconOrigin: 'emoji' }));
      };
      const buildIconBtn = (parent, key, keywords, activeIconKey) => {
        const label = displayName(keywords);
        const option = optionButton(parent, 'fe-rich-callout-emoji fe-rich-callout-line-icon', '', label);
        setIcon(option, key);
        const selected = !isEmoji(current.attrs.icon) && activeIconKey === key; option.classList.toggle('is-selected', selected); option.setAttribute('aria-pressed', String(selected));
        option.addEventListener('click', () => choose({ icon: key, iconOrigin: 'metadata' }));
      };
      const render = () => {
        tabEmoji.classList.toggle('is-active', mode === 'emoji'); tabEmoji.setAttribute('aria-pressed', String(mode === 'emoji'));
        tabIcon.classList.toggle('is-active', mode === 'icon'); tabIcon.setAttribute('aria-pressed', String(mode === 'icon'));
        search.placeholder = mode === 'emoji' ? '搜索或粘贴 emoji' : '搜索线性图标（中/英文）';
        search.setAttribute('aria-label', search.placeholder);
        const query = search.value.trim().toLowerCase();
        const cats = mode === 'emoji' ? EMOJI_CATEGORIES : ICON_CATEGORIES;
        footer.hidden = !!query;
        scrollEl.replaceChildren();
        scrollEl.scrollTop = 0;
        if (query) {
          const grid = document.createElement('div'); grid.className = 'fe-rich-callout-grid'; scrollEl.appendChild(grid);
          if (mode === 'emoji') {
            const values = EMOJIS.filter(([emoji, name]) => emoji === query || name.toLowerCase().includes(query));
            const graphemes = Array.from(new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(query));
            const custom = graphemes.length === 1 && isEmoji(query) && !values.some(([emoji]) => emoji === query) ? [[query, '使用自定义表情']] : [];
            for (const [emoji, name] of [...custom, ...values]) buildEmojiBtn(grid, emoji, name);
            if (!custom.length && !values.length) { const empty = document.createElement('div'); empty.className = 'fe-rich-callout-emoji-empty'; empty.textContent = '没有匹配的表情'; grid.appendChild(empty); }
          } else {
            const activeIconKey = ICONS.some(([key]) => key === current.attrs.icon) ? current.attrs.icon : 'info';
            const values = ICONS.filter(([key, name]) => key.includes(query) || name.toLowerCase().includes(query));
            for (const [key, name] of values) buildIconBtn(grid, key, name, activeIconKey);
            if (!values.length) { const empty = document.createElement('div'); empty.className = 'fe-rich-callout-emoji-empty'; empty.textContent = '没有匹配的线性图标'; grid.appendChild(empty); }
          }
          return;
        }
        const activeIconKey = ICONS.some(([key]) => key === current.attrs.icon) ? current.attrs.icon : 'info';
        for (const [catKey, label] of cats) {
          const section = document.createElement('div'); section.className = 'fe-rich-callout-section'; section.setAttribute('data-cat', catKey);
          const heading = document.createElement('div'); heading.className = 'fe-rich-callout-section-title'; heading.textContent = label; section.appendChild(heading);
          const grid = document.createElement('div'); grid.className = 'fe-rich-callout-grid'; section.appendChild(grid);
          if (mode === 'emoji') {
            for (const [emoji, name, itemCat] of EMOJIS) {
              if (itemCat === catKey) buildEmojiBtn(grid, emoji, name);
            }
          } else {
            for (const [key, name, itemCat] of ICONS) {
              if (itemCat === catKey) buildIconBtn(grid, key, name, activeIconKey);
            }
          }
          scrollEl.appendChild(section);
        }
        renderFooter(cats);
      };
      scrollEl.addEventListener('scroll', syncNav, { passive: true });
      tabEmoji.addEventListener('click', () => { if (mode !== 'emoji') { mode = 'emoji'; search.value = ''; render(); } });
      tabIcon.addEventListener('click', () => { if (mode !== 'icon') { mode = 'icon'; search.value = ''; render(); } });
      search.addEventListener('input', render); render(); placePanel(icon); requestAnimationFrame(() => search.focus());
    };
    const showColors = () => {
      const element = openPanel(color, 'fe-rich-callout-color-panel'); element.setAttribute('aria-label', '高亮块颜色');
      const section = text => { const label = document.createElement('div'); label.className = 'fe-rich-callout-menu-label'; label.textContent = text; element.appendChild(label); };
      const options = className => { const row = document.createElement('div'); row.className = className; element.appendChild(row); return row; };
      const [fill, border] = containerColors(current.attrs.kind);
      const activeBorder = matchSwatch(border, BORDER_COLORS);
      const activeFill = matchSwatch(fill, FILL_COLORS);
      section('边框颜色');
      const borders = options('fe-rich-callout-swatches');
      for (const [name, value] of BORDER_COLORS) {
        const option = optionButton(borders, 'fe-rich-callout-swatch', '', name + '边框'); option.style.setProperty('--fe-callout-swatch', value); option.classList.toggle('is-transparent', value === 'transparent');
        const selected = activeBorder === value; option.classList.toggle('is-selected', selected); option.setAttribute('aria-pressed', String(selected));
        option.addEventListener('click', () => choose({ kind: containerKind(fill, value) }));
      }
      section('填充颜色');
      const fills = options('fe-rich-callout-swatches fe-rich-callout-fill-colors');
      for (const [name, value] of FILL_COLORS) {
        const option = optionButton(fills, 'fe-rich-callout-swatch', '', name + '填充'); option.style.setProperty('--fe-callout-swatch', value); option.classList.toggle('is-transparent', value === 'transparent');
        const selected = activeFill === value; option.classList.toggle('is-selected', selected); option.setAttribute('aria-pressed', String(selected));
        option.addEventListener('click', () => choose({ kind: containerKind(value, border) }));
      }
      const reset = optionButton(element, 'fe-rich-callout-reset', '恢复默认'); reset.addEventListener('click', () => choose({ kind: 'jdoc-light-gray', textColor: null }));
      placePanel(color);
    };
    const paint = () => {
      const [bg, border] = calloutColors(current.attrs.kind);
      dom.style.setProperty('--fe-rich-callout-color', bg); dom.style.borderColor = border || 'color-mix(in srgb, ' + bg + ', #1f2329 14%)';
      dom.style.color = current.attrs.textColor || '';
      dom.classList.toggle('has-title', !!current.attrs.title);
      if (title.value !== current.attrs.title) title.value = current.attrs.title;
      if (isEmoji(current.attrs.icon)) icon.textContent = current.attrs.icon;
      else setIcon(icon, ICONS.some(([key]) => key === current.attrs.icon) ? current.attrs.icon : 'info');
    };
    icon.addEventListener('mousedown', event => event.preventDefault());
    icon.addEventListener('click', event => { event.preventDefault(); event.stopPropagation(); focus(); showEmoji(); });
    color.addEventListener('click', event => { event.preventDefault(); event.stopPropagation(); focus(); showColors(); });
    title.addEventListener('input', () => update({ title: title.value }));
    title.addEventListener('keydown', event => { if (event.key === 'Enter') { event.preventDefault(); focus(); editor.commands.focus(); } });
    paint();
    return { dom, contentDOM: body, update(next) { if (next.type !== current.type) return false; current = next; paint(); return true; },
      destroy() { closePanel(); },
      stopEvent: event => icon.contains(event.target) || controls.contains(event.target) || event.target === title,
      ignoreMutation: mutation => mutation.target === dom || icon.contains(mutation.target) || controls.contains(mutation.target) || mutation.target === title };
  }; },
});
module.exports = { Callout, PALETTE, ICONS, ICON_CATEGORIES, EMOJIS, EMOJI_CATEGORIES, FONT_COLORS, BORDER_COLORS, FILL_COLORS, calloutColors, containerColors, containerKind };
