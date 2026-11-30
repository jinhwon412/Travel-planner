/* 설치형 앱용 로컬 기능
   - 지도 이미지: 이 기기의 IndexedDB에 저장
   - AI(카드 그림·이모지): 설정에 Anthropic API 키를 넣었을 때만 동작
   - 백업 내보내기 / 불러오기 */
(function(){
  const DB_NAME = "travel-planner", STORE = "blobs";
  const urls = new Map();
  function idb(){
    return new Promise((res, rej) => {
      const r = indexedDB.open(DB_NAME, 1);
      r.onupgradeneeded = () => r.result.createObjectStore(STORE);
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
  }
  async function tx(mode, fn){
    const db = await idb();
    return new Promise((res, rej) => {
      const t = db.transaction(STORE, mode), s = t.objectStore(STORE);
      const out = fn(s);
      t.oncomplete = () => res(out && "result" in out ? out.result : undefined);
      t.onerror = () => rej(t.error);
    });
  }
  const putBlob = (id, blob) => tx("readwrite", s => s.put(blob, id));
  const delBlob = id => tx("readwrite", s => s.delete(id));
  async function allBlobs(){
    const db = await idb();
    return new Promise((res, rej) => {
      const out = {}, t = db.transaction(STORE, "readonly"), c = t.objectStore(STORE).openCursor();
      c.onsuccess = () => { const cur = c.result; if(cur){ out[cur.key] = cur.value; cur.continue(); } };
      t.oncomplete = () => res(out); t.onerror = () => rej(t.error);
    });
  }

  window.blobUrl = id => urls.get(id) || "";
  window.blobsReady = allBlobs().then(all => {
    Object.entries(all).forEach(([id, b]) => urls.set(id, URL.createObjectURL(b)));
  }).catch(() => {});

  const assets = {
    async upload(file){
      if(file.size > 20 * 1024 * 1024){ const e = new Error("too large"); e.code = "too_large"; throw e; }
      const id = [...crypto.getRandomValues(new Uint8Array(16))].map(b => b.toString(16).padStart(2, "0")).join("");
      try{ await putBlob(id, file); }catch(err){ const e = new Error("quota"); e.code = "quota_or_state"; throw e; }
      urls.set(id, URL.createObjectURL(file));
      return { id, url: urls.get(id) };
    },
    async delete(id){
      await delBlob(id);
      if(urls.has(id)){ URL.revokeObjectURL(urls.get(id)); urls.delete(id); }
    }
  };

  /* AI: Anthropic API를 이 기기에서 바로 호출 */
  const KEY_NAME = "anthropic-api-key";
  const getKey = () => { try{ return localStorage.getItem(KEY_NAME) || ""; }catch(e){ return ""; } };
  const MODELS = { quick: "claude-haiku-5-5", default: "claude-sonnet-5-5" };
  async function sample(prompt, opts){
    const key = getKey();
    const r = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-api-key": key,
        "anthropic-version": "2023-06-01",
        "anthropic-dangerous-direct-browser-access": "true"
      },
      body: JSON.stringify({
        model: MODELS[(opts && opts.modelTier) || "default"] || MODELS.default,
        max_tokens: 8000,
        messages: [{ role: "user", content: prompt }]
      })
    });
    if(!r.ok){ const e = new Error("api " + r.status); e.code = "api_" + r.status; throw e; }
    const j = await r.json();
    return { text: (j.content || []).filter(c => c.type === "text").map(c => c.text).join("") };
  }

  window.claude = {
    async use(name){
      if(name === "assets") return assets;
      if(name === "sample") return getKey() ? sample : null;
      return null;   // db: 이 기기 저장(localStorage)을 써요
    }
  };

  /* ---------- 백업 ---------- */
  const LS_KEYS = ["seed-trips", "cache-trips", "cache-state"];
  const blobToDataUrl = b => new Promise((res, rej) => { const f = new FileReader(); f.onload = () => res(f.result); f.onerror = rej; f.readAsDataURL(b); });
  async function exportBackup(){
    const data = { app: "travel-planner", version: 1, exportedAt: new Date().toISOString(), blobs: {} };
    LS_KEYS.forEach(k => { try{ data[k] = JSON.parse(localStorage.getItem(k) || "null"); }catch(e){ data[k] = null; } });
    const all = await allBlobs();
    for(const [id, b] of Object.entries(all)) data.blobs[id] = await blobToDataUrl(b);
    const blob = new Blob([JSON.stringify(data)], { type: "application/json" });
    const a = document.createElement("a");
    const d = new Date();
    a.href = URL.createObjectURL(blob);
    a.download = `여행플래너-백업-${d.getFullYear()}${String(d.getMonth()+1).padStart(2,"0")}${String(d.getDate()).padStart(2,"0")}.json`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }
  async function importBackup(file){
    const data = JSON.parse(await file.text());
    if(!data || data.app !== "travel-planner") throw new Error("여행 플래너 백업 파일이 아니에요.");
    LS_KEYS.forEach(k => {
      if(data[k] == null) localStorage.removeItem(k);
      else localStorage.setItem(k, JSON.stringify(data[k]));
    });
    localStorage.setItem("migrated-db", "true");
    for(const [id, url] of Object.entries(data.blobs || {})){
      await putBlob(id, await (await fetch(url)).blob());
    }
  }

  /* ---------- 설정 창 ---------- */
  const css = document.createElement("style");
  css.textContent = `
    .setsec{border-top:1px solid var(--line);padding-top:14px;margin-top:16px}
    .setsec:first-of-type{border-top:none;padding-top:0;margin-top:0}
    .setsec h3{margin:0 0 6px;font-size:14px}
    .setsec p{margin:0 0 10px;font-size:12.5px;color:var(--muted);line-height:1.5}
    .setrow{display:flex;gap:8px;flex-wrap:wrap}
    .setmsg{font-size:12.5px;margin-top:8px;min-height:16px}
    .setmsg.bad{color:#b0442f} .setmsg.good{color:#23664f}`;
  document.head.appendChild(css);

  const wrap = document.createElement("div");
  wrap.className = "modal"; wrap.id = "settingsModal";
  wrap.innerHTML = `<div class="box" role="dialog" aria-labelledby="setTitle">
    <h2 id="setTitle">설정</h2>
    <div class="setsec">
      <h3>백업</h3>
      <p>여행 데이터는 이 기기(이 브라우저)에만 저장돼요. 다른 기기로 옮기거나 혹시 모를 때를 대비해 백업 파일을 저장해 두세요.</p>
      <div class="setrow">
        <button class="btn p" id="setExport" type="button">백업 파일 저장</button>
        <label class="btn s" style="display:inline-block;margin:0;color:var(--ink);font-size:14px">백업 불러오기<input type="file" id="setImport" accept="application/json,.json" hidden></label>
      </div>
      <div class="setmsg" id="setMsg"></div>
    </div>
    <div class="setsec">
      <h3>AI 기능 (선택)</h3>
      <p>새 여행 카드 그림과 분류 이모지를 AI가 만들어요. Anthropic API 키가 필요하고, 사용량만큼 요금이 나와요. 키는 이 기기에만 저장돼요. 키가 없으면 기본 그림을 써요.</p>
      <div class="setrow">
        <input id="setKey" type="password" placeholder="sk-ant-..." autocomplete="off" style="flex:1 1 200px">
        <button class="btn p" id="setKeySave" type="button">저장</button>
        <button class="btn s" id="setKeyDel" type="button">지우기</button>
      </div>
      <div class="setmsg" id="setKeyMsg"></div>
    </div>
    <div class="row"><button class="btn s" id="setClose" type="button">닫기</button></div>
  </div>`;
  function mount(){
    document.body.appendChild(wrap);
    const $ = id => document.getElementById(id);
    const msg = (id, t, cls) => { const el = $(id); el.textContent = t; el.className = "setmsg " + (cls || ""); };
    const keyState = () => msg("setKeyMsg", getKey() ? "API 키가 저장돼 있어요." : "API 키 없음 · 기본 그림을 써요.");
    $("setClose").onclick = () => wrap.classList.remove("on");
    wrap.addEventListener("click", e => { if(e.target === wrap) wrap.classList.remove("on"); });
    $("setExport").onclick = () => exportBackup().then(() => msg("setMsg", "백업 파일을 저장했어요. 다운로드 폴더를 확인하세요.", "good"))
                                                 .catch(() => msg("setMsg", "백업 파일을 만들지 못했어요.", "bad"));
    $("setImport").onchange = async e => {
      const f = e.target.files[0]; if(!f) return;
      try{ await importBackup(f); msg("setMsg", "불러왔어요. 화면을 새로 고칠게요…", "good"); setTimeout(() => location.reload(), 700); }
      catch(err){ msg("setMsg", err.message && /백업/.test(err.message) ? err.message : "파일을 읽지 못했어요. 이 앱에서 저장한 백업 파일인지 확인해 주세요.", "bad"); }
      e.target.value = "";
    };
    $("setKeySave").onclick = () => {
      const v = $("setKey").value.trim();
      if(!/^sk-ant-/.test(v)){ msg("setKeyMsg", "sk-ant- 로 시작하는 키를 넣어 주세요.", "bad"); return; }
      localStorage.setItem(KEY_NAME, v); $("setKey").value = ""; keyState();
    };
    $("setKeyDel").onclick = () => { localStorage.removeItem(KEY_NAME); keyState(); };
    window.openSettings = () => { keyState(); msg("setMsg", ""); wrap.classList.add("on"); };
  }
  if(document.body) mount(); else document.addEventListener("DOMContentLoaded", mount);

  /* 오프라인에서도 열리게 */
  if("serviceWorker" in navigator && location.protocol !== "file:"){
    window.addEventListener("load", () => navigator.serviceWorker.register("sw.js").catch(() => {}));
  }
})();
