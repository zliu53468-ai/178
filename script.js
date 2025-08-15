/*******************************
 * 百家樂 AI（持久化 + 暖啟動 + 下注建議 + 離線預訓練 + 模擬 + 匯出/匯入 + 自動啟動 + 可調門檻＆密碼 + 預設備份嵌入）
 *******************************/

// ==== UI 元素 ====
const loginContainer = document.querySelector('.login-container');
const passwordInput  = document.getElementById('password-input');
const loginBtn       = document.getElementById('login-btn');
const loginStatusEl  = document.getElementById('login-status');
const appContainer   = document.querySelector('.app-container');

const historyEl   = document.getElementById('history');
const probBEl     = document.getElementById('prob-B');
const probPEl     = document.getElementById('prob-P');
const probTEl     = document.getElementById('prob-T');
const suggestionEl= document.getElementById('suggestion');

const btnB    = document.getElementById('btn-B');
const btnP    = document.getElementById('btn-P');
const btnT    = document.getElementById('btn-T');
const btnUndo = document.getElementById('btn-undo');
const btnReset= document.getElementById('btn-reset');

const currentCapitalEl = document.getElementById('current-capital');
const currentStakeEl   = document.getElementById('current-stake');
const lossStreakEl     = document.getElementById('loss-streak');

const setCapital5000Btn  = document.getElementById('set-capital-5000');
const setCapital10000Btn = document.getElementById('set-capital-10000');
const setCapital20000Btn = document.getElementById('set-capital-20000');
const setCapital30000Btn = document.getElementById('set-capital-30000');
const setCapital40000Btn = document.getElementById('set-capital-40000');
const setCapital50000Btn = document.getElementById('set-capital-50000');

const btnWin  = document.getElementById('btn-win');
const btnLose = document.getElementById('btn-lose');

// ==== 全域狀態 ====
let gameHistory = [];               // 實戰歷史（持久化）
let aiPredictor = null;
let initialCapital = 10000;
let currentCapital = initialCapital;
let baseStake = 0;
let lastStake = 0;
let lossStreak = 0;

let isReadyToPredict = false;
let trainingAbort = false;

// ==== 訓練參數 ====
const INITIAL_SAMPLES = 5000;       // 首次無模型 → 5k 樣本
const INITIAL_ITERS   = 10000;      // 1 萬迭代（分段）
const LATER_ITERS     = 2000;       // 暖啟動後增量訓練
const CHUNK_ITERS     = 250;        // 每段迭代數（避免卡 UI）

// 隨機增強（讓模型別只記住你的實戰）
const AUGMENT_WITH_RANDOM = true;
const AUGMENT_SAMPLES     = 5000;

// ==== localStorage Key ====
const LS = {
  MODEL:    'bacc_ai_model_v1',
  HISTORY:  'bacc_ai_history_v1',
  META:     'bacc_ai_meta_v1',
  SETTINGS: 'bacc_ai_settings_v1'
};

/* --------------------------
 * 預設備份（請把你「匯出」得到的 JSON 物件貼到這裡）：
 * 例如：
 * const PRESEEDED_BACKUP = {
 *   "model":"<原樣字串>",
 *   "history":"<原樣字串>",
 *   "meta":"<原樣字串>",
 *   "settings":"<原樣字串>",
 *   "exportedAt":"2025-08-16T00:00:00.000Z",
 *   "app":"bacc_ai_model_v1"
 * };
 * -------------------------- */
const PRESEEDED_BACKUP = null; // ← 要預植就把 JSON 物件貼來（不是文字字串）

// 首次開啟、且 localStorage 還是空的時候，將預設備份灌入
(function seedOnce(){
  try{
    if (!PRESEEDED_BACKUP) return;
    const hasModel   = !!localStorage.getItem(LS.MODEL);
    const hasHistory = !!localStorage.getItem(LS.HISTORY);
    const hasMeta    = !!localStorage.getItem(LS.META);
    const hasSettings= !!localStorage.getItem(LS.SETTINGS);
    if (hasModel || hasHistory || hasMeta || hasSettings) return; // 已有資料不覆蓋

    const b = (typeof PRESEEDED_BACKUP === 'string')
      ? JSON.parse(PRESEEDED_BACKUP)
      : PRESEEDED_BACKUP;

    if (b && typeof b === 'object'){
      if (b.model)    localStorage.setItem(LS.MODEL,    b.model);
      if (b.history)  localStorage.setItem(LS.HISTORY,  b.history);
      if (b.meta)     localStorage.setItem(LS.META,     b.meta);
      if (b.settings) localStorage.setItem(LS.SETTINGS, b.settings);
      console.log('[seedOnce] 已灌入預設備份');
    }
  }catch(e){
    console.warn('[seedOnce] 灌入失敗：', e);
  }
})();

// ==== 預設設定（可在 UI 調整）====
// 門檻改為 0.5%～1.0%，預設 0.5%（0.005）
const DEFAULT_SETTINGS = {
  thresholdBP: 0.005,      // 下注門檻（只比較莊/閒；差距 >= 0.5% 才下注）
  simRounds: 10000,        // 模擬局數
  bankerCommission: 0.05,  // 莊家抽水
  passwords: []            // 自訂密碼清單（登入前也會套用）
};

// ==== 小工具 ====
const setStatus = msg => suggestionEl.innerHTML = msg;
const log = (...a) => console.log('[AI]', ...a);

function debounce(fn, ms=300){
  let t=null; return (...args)=>{ clearTimeout(t); t=setTimeout(()=>fn(...args), ms); };
}

function getSettings(){
  try{
    const raw = localStorage.getItem(LS.SETTINGS);
    const s = raw ? JSON.parse(raw) : {};
    return Object.assign({}, DEFAULT_SETTINGS, s);
  }catch(_){
    return {...DEFAULT_SETTINGS};
  }
}
function saveSettings(next){
  const base = getSettings();
  const merged = Object.assign({}, base, next || {});
  localStorage.setItem(LS.SETTINGS, JSON.stringify(merged));
  return merged;
}
function getThreshold(){ return getSettings().thresholdBP; }
function getSimRounds(){ return Math.max(1000, parseInt(getSettings().simRounds, 10) || 10000); }
function getCommission(){ const x = +getSettings().bankerCommission; return (x>=0 && x<1) ? x : 0.05; }

// 方便你把當前 localStorage 打包成可貼回 PRESEEDED_BACKUP 的 JS 片段
window.snapshotToPreseedString = function(){
  const payload = {
    model: localStorage.getItem(LS.MODEL) || null,
    history: localStorage.getItem(LS.HISTORY) || null,
    meta: localStorage.getItem(LS.META) || null,
    settings: localStorage.getItem(LS.SETTINGS) || null,
    exportedAt: new Date().toISOString(),
    app: 'bacc_ai_model_v1'
  };
  const snippet = `const PRESEEDED_BACKUP = ${JSON.stringify(payload, null, 2)};`;
  console.log('請複製以下內容，覆蓋到檔案上方 PRESEEDED_BACKUP 位置：\n\n', snippet);
  return snippet;
};

// ==== 資料產生 / 整理 ====
function buildHistory(n){
  const R = ['B','P','T']; const arr = new Array(n);
  for(let i=0;i<n;i++) arr[i] = R[(Math.random()*3)|0];
  return arr;
}
function makeDataset(history, inputSize=4){
  const ds = [];
  for(let i=0;i<history.length - inputSize; i++){
    const x = history.slice(i, i+inputSize);
    const y = history[i+inputSize];
    const input = x.map(r => r==='B'?1 : r==='P'?0 : 0.5);
    let output;
    if (y==='B') output=[1,0,0];
    else if (y==='P') output=[0,1,0];
    else output=[0,0,1];
    ds.push({input, output});
  }
  return ds;
}

// ==== 分段訓練 ====
function trainInChunks(nn, data, totalIters, chunkIters, onProgress, onDone){
  let done = 0;
  function step(){
    if (trainingAbort) return;
    const remain = totalIters - done;
    const iters  = Math.min(remain, chunkIters);
    nn.train(data, {
      iterations: iters,
      errorThresh: 0.005,
      learningRate: 0.03,
      log: false
    });
    done += iters;
    onProgress && onProgress(done, totalIters);
    if (done < totalIters){
      (typeof requestIdleCallback==='function')
        ? requestIdleCallback(step, {timeout:50})
        : setTimeout(step, 0);
    }else{
      onDone && onDone();
    }
  }
  step();
}

// ==== 資本控制 ====
function setInitialCapital(amount){
  initialCapital = amount;
  currentCapital = initialCapital;
  baseStake = initialCapital * 0.05;
  lastStake = baseStake;
  lossStreak = 0;
  updateUI();
}
function calculateStake(){
  const stakes = [0.05,0.15,0.3,0.5];
  return lossStreak < stakes.length ? initialCapital * stakes[lossStreak] : 0;
}

// ==== 安全讀取輸出 ====
function readOutputAsArray(out){
  let arr;
  if (Array.isArray(out)) arr = out.slice(0,3);
  else if (out && typeof out==='object') arr = Object.values(out).slice(0,3);
  else arr = [0,0,0];
  arr = arr.map(v => Number.isFinite(+v) ? +v : 0);
  const sum = arr[0]+arr[1]+arr[2];
  if (!(sum>0)) return { probs:[1/3,1/3,1/3], degenerate:true };
  return { probs:[arr[0]/sum, arr[1]/sum, arr[2]/sum], degenerate:false };
}

// ==== 下注建議（只比較莊/閒；達門檻就押較高者） ====
function renderAiBetSuggestion(probB, probP, probT, opts = {}) {
  const stake = typeof opts.stake === 'number' ? opts.stake : null;
  const diff = Math.abs(probB - probP);
  const curThreshold = getThreshold(); // 0.005 ~ 0.01

  const pctB = (probB*100).toFixed(2);
  const pctP = (probP*100).toFixed(2);
  const pctT = (probT*100).toFixed(2);

  if (!(probB + probP + probT > 0)) {
    suggestionEl.innerHTML = '輸出過低，暫以均分（觀望）';
    return;
  }

  if (diff >= curThreshold) {
    const side = probB > probP ? '莊' : '閒';
    const gap  = (diff*100).toFixed(2);
    const sidePct = (Math.max(probB, probP)*100).toFixed(2);
    suggestionEl.innerHTML = `
      <div>莊家 ${pctB}% / 閒家 ${pctP}% / 和局 ${pctT}%</div>
      <div style="margin-top:6px;font-weight:700;">
        下注建議：<span style="padding:2px 8px;border-radius:10px;box-shadow:0 0 10px rgba(0,255,231,.55);">${side}</span>
        （優勢 ${gap}%｜${side} 機率 ${sidePct}%）
        ${stake !== null ? `｜建議下注金額：${stake.toFixed(2)}` : ''}
      </div>
    `;
  } else {
    suggestionEl.innerHTML = `
      <div>莊家 ${pctB}% / 閒家 ${pctP}% / 和局 ${pctT}%</div>
      <div style="margin-top:6px;font-weight:700;">下注建議：觀望（莊/閒差距 < ${(curThreshold*100).toFixed(1)}%）</div>
    `;
  }
}

// ==== 預測 ====
function predictNextResult(){
  if (!aiPredictor){
    probBEl.textContent = probPEl.textContent = probTEl.textContent = '—';
    setStatus('AI 模組尚未載入');
    currentStakeEl.textContent = (calculateStake()||0).toFixed(2);
    return;
  }
  if (!isReadyToPredict){
    probBEl.textContent = probPEl.textContent = probTEl.textContent = '—';
    setStatus('AI 訓練中…請稍候');
    currentStakeEl.textContent = (calculateStake()||0).toFixed(2);
    return;
  }
  if (gameHistory.length < 4){
    probBEl.textContent = probPEl.textContent = probTEl.textContent = '—';
    setStatus('請累積至少 4 局紀錄');
    currentStakeEl.textContent = (calculateStake()||0).toFixed(2);
    return;
  }

  lastStake = calculateStake();
  currentStakeEl.textContent = lastStake.toFixed(2);

  if (gameHistory.length <= 15){
    probBEl.textContent = probPEl.textContent = probTEl.textContent = '—';
    setStatus(`累計局數 ${gameHistory.length} 局，建議觀望`);
    return;
  }

  const input = gameHistory.slice(-4).map(r => r==='B'?1 : r==='P'?0 : 0.5);
  let out;
  try{ out = aiPredictor.run(input); }
  catch(e){ log('run() error', e); setStatus('模型輸出異常'); return; }

  const { probs:[probB,probP,probT], degenerate } = readOutputAsArray(out);

  probBEl.textContent = (probB*100).toFixed(2);
  probPEl.textContent = (probP*100).toFixed(2);
  probTEl.textContent = (probT*100).toFixed(2);

  if (degenerate) {
    suggestionEl.innerHTML = '輸出過低，暫以均分（觀望）';
  } else {
    renderAiBetSuggestion(probB, probP, probT, { stake: lastStake });
  }
}

// ==== UI 邏輯 ====
function handleWin(){ currentCapital += lastStake; lossStreak = 0; lastStake = calculateStake(); updateUI(); }
function handleLose(){ currentCapital -= lastStake; lossStreak++;  lastStake = calculateStake(); updateUI(); }
function handleResult(result){
  gameHistory.push(result);
  saveHistoryDebounced();
  updateUI();
}
function handleUndo(){ if (gameHistory.length){ gameHistory.pop(); saveHistoryDebounced(); updateUI(); } }
function handleReset(){
  gameHistory = []; lossStreak=0; currentCapital=initialCapital; lastStake=baseStake;
  saveHistoryDebounced();
  updateUI();
}
function updateUI(){
  historyEl.textContent = gameHistory.length ? gameHistory.join(' ') : '—';
  currentCapitalEl.textContent = currentCapital.toFixed(2);
  lossStreakEl.textContent     = lossStreak;
  predictNextResult();
}
function handleCapitalButtonClick(e){
  document.querySelectorAll('.button-group .neon-btn').forEach(btn => btn.classList.remove('active'));
  e.target.classList.add('active');
  setInitialCapital(parseInt(e.target.textContent.replace(/,/g,''),10));
}

// ==== 持久化（模型 / 歷史） ====
function saveHistory(){
  try{
    localStorage.setItem(LS.HISTORY, JSON.stringify(gameHistory.slice(-10000))); // 最多留 1 萬手
  }catch(e){ log('saveHistory error', e); }
}
const saveHistoryDebounced = debounce(saveHistory, 300);

function saveModel(){
  try{
    if (!aiPredictor) return;
    const json = aiPredictor.toJSON();
    localStorage.setItem(LS.MODEL, JSON.stringify(json));
    localStorage.setItem(LS.META, JSON.stringify({ savedAt: Date.now() }));
  }catch(e){ log('saveModel error', e); }
}
const saveModelDebounced = debounce(saveModel, 600);

function loadHistory(){
  try{
    const raw = localStorage.getItem(LS.HISTORY);
    if (raw){ gameHistory = JSON.parse(raw); }
    else { gameHistory = []; }
  }catch(e){ gameHistory=[]; log('loadHistory error', e); }
}

function loadModelIfAny(){
  try{
    const raw = localStorage.getItem(LS.MODEL);
    if (!raw) return false;
    const json = JSON.parse(raw);
    aiPredictor = new brain.NeuralNetwork({ activation:'sigmoid', hiddenLayers:[8,8] });
    aiPredictor.fromJSON(json);
    isReadyToPredict = true;
    setStatus('已載入舊模型（暖啟動完成）');
    return true;
  }catch(e){
    log('loadModel error', e);
    aiPredictor = null; isReadyToPredict=false;
    return false;
  }
}

// ==== 初始化 / 訓練 ====
function coldStartTrain(){ // 沒有舊模型 → 冷啟動全訓
  aiPredictor = new brain.NeuralNetwork({ activation:'sigmoid', hiddenLayers:[8,8] });
  const hist5k = buildHistory(INITIAL_SAMPLES);
  const data   = makeDataset(hist5k);
  setStatus('AI 初始化訓練中（5,000 筆 / 10,000 次迭代）… 0%');

  trainInChunks(
    aiPredictor, data, INITIAL_ITERS, CHUNK_ITERS,
    (done,total)=> setStatus(`AI 初始化訓練中… ${(done/total*100).toFixed(1)}%`),
    ()=>{
      isReadyToPredict = true;
      setStatus('AI 初始訓練完成，可開始預測');
      saveModelDebounced();
      predictNextResult();

      // 再做一次增量：用你的實戰歷史 + 隨機增強（可選）
      incrementalTrainWithSession();
    }
  );
}

function incrementalTrainWithSession(){ // 有無舊模型都可呼叫
  const combined = gameHistory.slice();
  if (AUGMENT_WITH_RANDOM) combined.push(...buildHistory(AUGMENT_SAMPLES));
  if (combined.length < 8){
    predictNextResult();
    return;
  }
  const ds = makeDataset(combined);
  setStatus('增量訓練中… 0%');
  trainInChunks(
    aiPredictor, ds, LATER_ITERS, CHUNK_ITERS,
    (done,total)=> setStatus(`增量訓練中… ${(done/total*100).toFixed(1)}%`),
    ()=>{
      setStatus('增量訓練完成 ✅');
      saveModelDebounced();
      predictNextResult();
    }
  );
}

function initializeModel(){
  if (typeof brain === 'undefined'){
    setStatus('AI 模組載入失敗（缺少 brain.js）');
    return;
  }
  setInitialCapital(initialCapital);

  // 先載入歷史
  loadHistory();

  // 若有舊模型：暖啟動 → 立即可預測，再做增量訓練
  const hasOld = loadModelIfAny();
  if (hasOld){
    predictNextResult();
    incrementalTrainWithSession();
  }else{
    coldStartTrain();
  }
}

// ==== 高階操作 ====
function hardResetModel(){
  try{
    localStorage.removeItem(LS.MODEL);
    localStorage.removeItem(LS.HISTORY);
    localStorage.removeItem(LS.META);
  }catch(e){ log('hardReset error', e); }
  aiPredictor=null; isReadyToPredict=false;
  gameHistory=[]; updateUI();
  setStatus('已清空模型與歷史，重新訓練中…');
  initializeModel();
}

// ==== 登入（支援自訂密碼清單）====
const DEFAULT_PASSWORDS = ['pass1','pass2','pass3','pass4','pass5'];
function checkPassword(){
  const entered = (passwordInput.value || '').trim();
  const s = getSettings();
  const custom = Array.isArray(s.passwords) ? s.passwords : [];
  const validList = [...new Set([...DEFAULT_PASSWORDS, ...custom.map(x=>String(x).trim()).filter(Boolean)])];
  if (validList.includes(entered)){
    loginContainer.style.display = 'none';
    appContainer.style.display   = 'flex';
    initializeModel();
    // 登入後也執行一次（原本流程）
    setTimeout(autoBootstrapWithDefaults, 100);
  }else{
    loginStatusEl.textContent = '密碼錯誤，請重新輸入';
    loginStatusEl.style.color = '#ff6347';
  }
}

// ==== 事件 ====
loginBtn.addEventListener('click', checkPassword);
passwordInput.addEventListener('keypress', e=>{ if(e.key==='Enter') checkPassword(); });

btnB.addEventListener('click', ()=>handleResult('B'));
btnP.addEventListener('click', ()=>handleResult('P'));
btnT.addEventListener('click', ()=>handleResult('T'));
btnUndo.addEventListener('click', handleUndo);
btnReset.addEventListener('click', handleReset);
btnWin.addEventListener('click', handleWin);
btnLose.addEventListener('click', handleLose);

[
  setCapital5000Btn,setCapital10000Btn,setCapital20000Btn,
  setCapital30000Btn,setCapital40000Btn,setCapital50000Btn
].forEach(btn => btn && btn.addEventListener('click', handleCapitalButtonClick));

window.addEventListener('beforeunload', ()=>{
  try{ saveHistory(); saveModel(); }catch(_) {}
});

/* =========================
 * 匯出 / 匯入
 * ========================= */
async function exportState() {
  const payload = {
    model: localStorage.getItem(LS.MODEL) || null,
    history: localStorage.getItem(LS.HISTORY) || null,
    meta: localStorage.getItem(LS.META) || null,
    settings: localStorage.getItem(LS.SETTINGS) || null,
    exportedAt: new Date().toISOString(),
    app: 'bacc_ai_model_v1'
  };
  const blob = new Blob([JSON.stringify(payload)], {type: 'application/json'});
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `bacc_ai_backup_${Date.now()}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

async function importStateFromFile(file) {
  const text = await file.text();
  const data = JSON.parse(text);
  if (!data) { alert('匯入檔案格式不正確'); return; }
  try {
    if (data.model)    localStorage.setItem(LS.MODEL, data.model);
    if (data.history)  localStorage.setItem(LS.HISTORY, data.history);
    if (data.meta)     localStorage.setItem(LS.META, data.meta);
    if (data.settings) localStorage.setItem(LS.SETTINGS, data.settings);
    loadHistory();
    const ok = loadModelIfAny();
    isReadyToPredict = !!ok;
    updateUI();
    alert('匯入完成，已載入模型、歷史與設定');
  } catch (e) {
    console.error('importState error', e);
    alert('匯入失敗：' + e.message);
  }
}

/* =========================
 * 離線預訓練 + 10k 模擬（自動）
 * ========================= */

const OFFLINE = { inputSize: 12 };

// 你的多桌牌路（同系統）— 內建（可自行替換/增加）
const DEFAULT_ROADS = [
  "BBPPPBBBPPPTBPBBPPBPPBBPBPBTTBBTBBTB",
  "BPTPTBPPPBBPPPBBBBBBPBBB",
  "PBBTPPBPBBBBBBPPBTTBBPPPPBTBBBPPBTP",
  "BBBBBTBBPBBPBBPBBPPPBBBBBBPBPTTTPPP",
  "PPBBBBBBTTBBTBBPPPBPPBPPBPPBBPPTPB",
  "PPPPBPTTBPBTPPTPPPBBPPBBBBTPPPBPPBPB",
  "PBBPPPBPBBPPBBBPPPBBTPBBPBPPPPBBP",
  "BPBPPBBBPBPPBPPBBBPPPPPPTPP"
];

// 自動插入設定卡片 + 報告卡片（門檻滑桿 0.5%～1.0%）
(function injectCards(){
  if (!appContainer) return;

  const cfg = getSettings();
  const card1 = document.createElement('div');
  card1.className = 'card';
  card1.style.marginTop = '12px';
  card1.innerHTML = `
    <div class="card-title">系統設定</div>
    <div style="display:grid; gap:10px;">
      <label>下注門檻：<span id="thresh-label">${(cfg.thresholdBP*100).toFixed(1)}%</span>
        <input id="thresh-range" type="range" min="0.5" max="1" step="0.1" value="${(cfg.thresholdBP*100).toFixed(1)}" />
      </label>
      <label>模擬局數：
        <input id="sim-rounds" type="number" min="1000" step="1000" value="${cfg.simRounds}" style="width:120px;" />
      </label>
      <label>莊家抽水（%）：
        <input id="banker-comm" type="number" min="0" max="10" step="0.1" value="${(cfg.bankerCommission*100).toFixed(1)}" style="width:120px;" />
      </label>
      <label>自訂密碼清單（逗號分隔）：
        <input id="pwd-list" type="text" placeholder="例：trial10,trial21,trial32" value="${(cfg.passwords||[]).join(',')}" />
      </label>
      <div class="button-group">
        <button id="btn-save-settings" class="neon-btn">儲存設定</button>
        <button id="btn-export" class="neon-btn">匯出模型/歷史/設定</button>
        <label class="neon-btn" style="cursor:pointer; display:inline-flex; align-items:center; gap:6px;">
          匯入
          <input id="file-import" type="file" accept="application/json" style="display:none;">
        </label>
      </div>
    </div>
  `;
  appContainer.appendChild(card1);

  const card2 = document.createElement('div');
  card2.className = 'card';
  card2.style.marginTop = '12px';
  card2.innerHTML = `
    <div class="card-title">離線學習與模擬（自動）</div>
    <div id="pretrain-report" style="margin-top:8px; font-size:14px; line-height:1.5;">系統準備中…</div>
  `;
  appContainer.appendChild(card2);

  // 綁定設定事件
  const elRange = document.getElementById('thresh-range');
  const elLabel = document.getElementById('thresh-label');
  elRange?.addEventListener('input', ()=>{
    elLabel.textContent = `${parseFloat(elRange.value).toFixed(1)}%`;
  });

  document.getElementById('btn-save-settings')?.addEventListener('click', ()=>{
    const rounds = parseInt(document.getElementById('sim-rounds').value,10) || 10000;
    const commPct = parseFloat(document.getElementById('banker-comm').value) || 5;
    const pwdRaw = String(document.getElementById('pwd-list').value || '');
    const pwds = pwdRaw.split(',').map(x=>x.trim()).filter(Boolean);

    const next = saveSettings({
      thresholdBP: (parseFloat(elRange.value)||0.5)/100,        // 0.5%~1.0%
      simRounds: Math.max(1000, rounds),
      bankerCommission: Math.min(0.5, Math.max(0, commPct/100)), // 安全限制 0~50%
      passwords: pwds
    });
    alert('設定已儲存！\n門檻：' + (next.thresholdBP*100).toFixed(1) + '%，模擬局數：' + next.simRounds + '，抽水：' + (next.bankerCommission*100).toFixed(1) + '%\n自訂密碼：' + (next.passwords||[]).join(', '));
  });

  document.getElementById('btn-export')?.addEventListener('click', exportState);
  document.getElementById('file-import')?.addEventListener('change', (e)=>{
    const f = e.target.files?.[0]; if (f) importStateFromFile(f);
  });
})();

function cleanRoadLine(line){
  return (line || '').toUpperCase().replace(/[^BPT]/g, '');
}
function parseMultiRoads(raw){
  return (raw||'').split(/\r?\n/).map(cleanRoadLine).filter(s=>s.length>0);
}
function buildMarkovGenerator(seqs){
  const states = ['B','P','T'];
  const idx = s => states.indexOf(s);
  const M = Array.from({length:3}, ()=>[1,1,1]); // Laplace smoothing
  for (const s of seqs){
    for (let i=1;i<s.length;i++){
      const a = idx(s[i-1]), b = idx(s[i]);
      if (a>=0 && b>=0) M[a][b] += 1;
    }
  }
  const P = M.map(row=>{
    const sum = row[0]+row[1]+row[2];
    return row.map(v=>v/sum);
  });
  function next(prev){
    const a = idx(prev);
    const r = Math.random();
    if (a<0){ return r<1/3?'B':(r<2/3?'P':'T'); }
    const c0 = P[a][0], c1 = P[a][0]+P[a][1];
    if (r < c0) return 'B';
    if (r < c1) return 'P';
    return 'T';
  }
  return { P, next, states };
}

// ======= 修正重點：seqToSamples 對字串先 split 成陣列，避免 x.map 錯誤 =======
function seqToSamples(seq, inputSize=12){
  const ds = [];
  for(let i=0;i<seq.length - inputSize;i++){
    const x = seq.slice(i, i+inputSize).split(''); // ← 重要修正
    const y = seq[i+inputSize];
    const input = x.map(r => r==='B'?1 : r==='P'?0 : 0.5);
    let output;
    if (y==='B') output=[1,0,0];
    else if (y==='P') output=[0,1,0];
    else output=[0,0,1];
    ds.push({input, output});
  }
  return ds;
}

async function pretrainFromExternalRoads(rawText){
  if (typeof brain === 'undefined'){
    alert('缺少 brain.js，請先引入');
    return null;
  }
  const lines = parseMultiRoads(rawText);
  if (lines.length===0){
    alert('沒有有效的牌路資料');
    return null;
  }
  const merged = lines.join('T');          // 防止跨桌直黏
  const ds = seqToSamples(merged);

  if (!window.aiPredictor){
    window.aiPredictor = new brain.NeuralNetwork({ activation:'sigmoid', hiddenLayers:[12,12] });
  }
  const nn = window.aiPredictor;

  // 分段訓練（8,000 迭代）
  const chunk = 300, total = 8000;
  await new Promise(resolve=>{
    (function step(done=0){
      const iter = Math.min(chunk, total-done);
      nn.train(ds, { iterations: iter, learningRate:0.03, errorThresh:0.005, log:false });
      const nextDone = done + iter;
      if (nextDone < total){
        (typeof requestIdleCallback==='function')
          ? requestIdleCallback(()=>step(nextDone), {timeout:50})
          : setTimeout(()=>step(nextDone), 0);
      } else resolve();
    })();
  });

  try{
    localStorage.setItem(LS.MODEL, JSON.stringify(nn.toJSON()));
    localStorage.setItem(LS.META,  JSON.stringify({ savedAt: Date.now(), note:'offline-pretrained' }));
  }catch(e){ console.warn('保存預訓練模型失敗', e); }

  const gen = buildMarkovGenerator(lines);
  return { lines, gen, samples: ds.length };
}

function runSimulation(gen, rounds, policy='AI'){
  if (!gen) throw new Error('缺少馬可夫產生器');
  if (!window.aiPredictor) throw new Error('沒有可用模型（aiPredictor）');

  const nn = window.aiPredictor;
  const hist = [];
  let bets=0, wins=0, losses=0, ties=0, pnl=0;
  let prev = Math.random()<0.5?'B':'P';

  const threshold = getThreshold();
  const commission = getCommission();

  for (let i=0;i<rounds;i++){
    const y = gen.next(prev);
    prev = y;

    const need = 12;
    const padT = Math.max(0, need - hist.length);
    const inputVec = (padT>0 ? Array(padT).fill('T').concat(hist) : hist.slice(-need));
    const input = inputVec.map(r => r==='B'?1 : r==='P'?0 : 0.5);

    let pB,pP,pT;
    if (policy==='AI'){
      const out = nn.run(input);
      const arr = Array.isArray(out) ? out.slice(0,3)
                 : (out && typeof out==='object') ? Object.values(out).slice(0,3)
                 : [0,0,0];
      const s = Math.max(1e-9, arr[0]+arr[1]+arr[2]);
      pB=arr[0]/s; pP=arr[1]/s; pT=arr[2]/s;
    }else{
      const u = Math.random();
      pB=u; pP=1-u; pT=0;
    }

    let side = null;
    if (Math.abs(pB-pP) >= threshold) side = (pB>pP)?'B':'P';

    hist.push(y);
    if (hist.length>1000) hist.shift();

    if (!side) continue;
    bets += 1;

    if (y==='T'){
      ties += 1;
    }else if (y===side){
      wins += 1;
      pnl += (side==='B') ? (1 - commission) : 1;
    }else{
      losses += 1;
      pnl -= 1;
    }
  }
  const hit = (wins+losses)>0 ? (wins/(wins+losses)) : 0;
  const avg = bets>0 ? (pnl/bets) : 0;
  return { rounds, bets, wins, losses, ties, hitRate:hit, avgUnitReturn:avg };
}

// 自動流程：用內建多桌路預訓練 + AI/隨機 模擬
async function autoBootstrapWithDefaults(){
  const rpt = document.getElementById('pretrain-report');
  const say = (html)=>{ if (rpt) rpt.innerHTML = html; };
  try{
    const raw = DEFAULT_ROADS.join('\n');
    say('正在以內建多桌牌路進行離線預訓練…');
    const res = await pretrainFromExternalRoads(raw);
    if (!res) return;
    const gen = res.gen;
    const P = gen.P.map(r=>r.map(v=>Number(v.toFixed(3))));

    const rounds = getSimRounds();
    say('預訓練完成，開始模擬（AI 與隨機）…');

    const ai = runSimulation(gen, rounds, 'AI');
    const rd = runSimulation(gen, rounds, 'RANDOM');

    const html =
      `✅ 已完成預訓練（樣本 ${res.samples.toLocaleString()}）。<br/>
       <div style="margin-top:6px">轉移矩陣（上一手 → 下一手機率）：
       <pre style="white-space:pre-wrap;margin:6px 0;">${JSON.stringify(P)}</pre></div>
       <b>AI 策略（${rounds.toLocaleString()} 局）</b><br/>
       ・下注次數：${ai.bets.toLocaleString()}（推注 ${ai.ties}）<br/>
       ・命中率（不含和）：${(ai.hitRate*100).toFixed(2)}%<br/>
       ・平均單位報酬（含莊抽水）：${ai.avgUnitReturn.toFixed(4)} /注<br/><br/>
       <b>隨機策略（${rounds.toLocaleString()} 局）</b><br/>
       ・下注次數：${rd.bets.toLocaleString()}（推注 ${rd.ties}）<br/>
       ・命中率（不含和）：${(rd.hitRate*100).toFixed(2)}%<br/>
       ・平均單位報酬（含莊抽水）：${rd.avgUnitReturn.toFixed(4)} /注<br/><br/>
       <small>門檻：${(getThreshold()*100).toFixed(1)}%｜抽水：${(getCommission()*100).toFixed(1)}%｜模擬局數：${rounds.toLocaleString()}</small>`;
    say(html);
    console.log('[AUTO-PRETRAIN]', {P, ai, rd, samples: res.samples});
  }catch(e){
    console.error('自動預訓練流程失敗：', e);
    say('❌ 自動流程失敗：' + e.message);
  }
}

// --- 開頁自動啟動（不管有沒有登入），避免卡在「系統準備中…」 ---
window.addEventListener('load', () => {
  try {
    if (typeof brain !== 'undefined') {
      setTimeout(autoBootstrapWithDefaults, 150);
    }
  } catch (e) {
    console.warn('[autostart] failed:', e);
  }
});