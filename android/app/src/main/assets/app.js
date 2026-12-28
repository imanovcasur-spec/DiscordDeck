(() => {
  'use strict';
  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
  const DEFAULTS = {mute:'Ctrl+Shift+M',deafen:'Ctrl+Shift+D',camera:'Ctrl+Shift+C',stream:'Ctrl+Shift+S',soundboard:'Ctrl+Shift+B',disconnect:'Ctrl+Shift+K',ptt:'V'};
  const LABELS = {mute:'Mikrofon',deafen:'Sağırlaşdır',camera:'Kamera',stream:'Ekran yayını',soundboard:'Səs paneli',disconnect:'Kanaldan çıx',ptt:'Bas-danış'};
  const BLE_SERVICE = 'e1040001-7b2a-4c4e-9a73-31deadc0de01';
  const BLE_CHARACTERISTIC = 'e1040002-7b2a-4c4e-9a73-31deadc0de01';
  const state = {
    mode: localStorage.getItem('dd.mode') || 'wifi',
    host: localStorage.getItem('dd.host') || '192.168.1.100',
    port: localStorage.getItem('dd.port') || '8765',
    token: localStorage.getItem('dd.token') || '',
    demo: localStorage.getItem('dd.demo') === 'true',
    locked: localStorage.getItem('dd.locked') === 'true',
    landscape: localStorage.getItem('dd.landscape') === 'true',
    shortcuts: {...DEFAULTS, ...JSON.parse(localStorage.getItem('dd.shortcuts') || '{}')},
    flags: {mute:false,deafen:false,camera:false,stream:false,soundboard:false},
    pttDown:false, pttLocked:false, pttQueue:Promise.resolve(), pointerId:null, paired:[], selectedAddress:'', bluetoothConnected:false,
    bleDevice:null, bleCharacteristic:null, pingTimer:null, toastTimer:null
  };

  const modal = $('#settingsModal');
  const connectionPill = $('#connectionStatus');

  function toast(message, kind='info') {
    const node = $('#toast'); node.textContent = message; node.dataset.kind = kind;
    node.classList.add('show'); clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(() => node.classList.remove('show'), 2400);
    if (window.AndroidBridge && typeof AndroidBridge.showToast === 'function') AndroidBridge.showToast(message);
  }
  function vibrate(ms=18) {
    try { if (window.AndroidBridge && AndroidBridge.vibrate) AndroidBridge.vibrate(ms); else if (navigator.vibrate) navigator.vibrate(ms); } catch (_) {}
  }
  function saveSettings() {
    for (const key of ['mode','host','port','token','demo','locked','landscape','shortcuts']) localStorage.setItem('dd.'+key, typeof state[key] === 'object' ? JSON.stringify(state[key]) : String(state[key]));
  }
  function endpoint() {
    const host = state.host.trim();
    if (!host) throw new Error('PC IP ünvanını daxil edin.');
    return `http://${host}:${Number(state.port) || 8765}`;
  }
  function updateStatus(text, online=false, ping=null, demo=false) {
    $('#connectionText').textContent = text;
    $('#pingText').textContent = ping == null ? '— ms' : `${Math.round(ping)} ms`;
    connectionPill.classList.toggle('online', online && !demo);
    connectionPill.classList.toggle('demo', demo);
    $('#modeLabel').textContent = `MOD: ${state.mode.toUpperCase()}`;
    $('#demoLabel').textContent = `DEMO: ${state.demo ? 'AKTİV' : 'SÖNÜLÜ'}`;
  }
  async function send(action, extra={}) {
    const hotkey = state.shortcuts[action];
    const payload = {action,hotkey,mode: extra.mode || 'tap',...(extra.state ? {state:extra.state} : {})};
    vibrate(action === 'ptt' ? 8 : 18);
    if (state.demo) {
      await new Promise(resolve => setTimeout(resolve, 45));
      return {ok:true,demo:true};
    }
    if (state.mode === 'bluetooth') {
      if (!window.AndroidBridge || !state.bluetoothConnected) throw new Error('Bluetooth cihazına qoşulmayıb.');
      const response = AndroidBridge.sendBluetooth(JSON.stringify(payload));
      let parsed; try { parsed = JSON.parse(response); } catch (_) { parsed = {ok: response === 'true'}; }
      if (!parsed.ok) throw new Error(parsed.error || 'Bluetooth əmri göndərilmədi.');
      return parsed;
    }
    if (state.mode === 'ble') return sendBle(payload);
    if (!state.token) throw new Error('PC alıcı tokenini daxil edin. Token Windows serveri başlayanda konsolda göstərilir.');
    let url; try { url = endpoint(); } catch (err) { throw err; }
    const response = await fetch(`${url}/trigger`, {method:'POST',headers:{'Content-Type':'application/json','X-DiscordDeck-Token':state.token},body:JSON.stringify(payload),signal:AbortSignal.timeout(3500)});
    const result = await response.json().catch(() => ({}));
    if (!response.ok || !result.ok) throw new Error(result.error || `PC alıcısı HTTP ${response.status}`);
    return result;
  }
  function sendPtt(stateName) {
    const targetDown = stateName === 'down';
    if (state.pttDown === targetDown) return state.pttQueue;
    // Update immediately on pointer input, then serialize network writes so a very
    // quick release cannot overtake the preceding key-down request.
    state.pttDown = targetDown;
    $('#pttButton').classList.toggle('pressed',targetDown);
    $('#pttMainText').textContent = targetDown ? 'DANIŞIRSAN' : 'BASILI SAXLA';
    $('#pttHint').textContent = targetDown ? (state.pttLocked ? 'PTT kilidlənib — toxunaraq aç' : 'Buraxdıqda mikrofon bağlanır') : 'Buraxdıqda mikrofon bağlanır';
    if (!targetDown) state.pointerId = null;
    state.pttQueue = state.pttQueue.catch(()=>{}).then(()=>send('ptt',{state:stateName,mode:'hold'})).catch(err=>toast(err.message,'error'));
    return state.pttQueue;
  }
  async function testConnection() {
    if (state.demo) { updateStatus('Demo aktiv',false,null,true); toast('Demo rejimi aktivdir. PC tələb olunmur.'); return; }
    try {
      const start = performance.now();
      if (!state.demo && ['wifi','usb'].includes(state.mode) && !state.token) throw new Error('PC alıcı tokenini daxil edin.');
      if (state.mode === 'bluetooth') {
        if (!state.bluetoothConnected) throw new Error('Əvvəl Bluetooth cihazına qoşulun.');
        updateStatus('Bluetooth qoşulub',true,performance.now()-start); toast('Bluetooth bağlantısı aktivdir.'); return;
      }
      if (state.mode === 'ble') {
        if (!state.bleCharacteristic) throw new Error('Əvvəl Web Bluetooth cihazına qoşulun.');
        updateStatus('BLE qoşulub',true,performance.now()-start); toast('BLE bağlantısı aktivdir.'); return;
      }
      const response = await fetch(`${endpoint()}/ping`,{signal:AbortSignal.timeout(2500),cache:'no-store'});
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const data = await response.json(); const elapsed = performance.now()-start;
      if (!data.ok) throw new Error('PC alıcısından cavab alınmadı.');
      updateStatus('PC bağlantısı aktiv',true,elapsed); toast(`Bağlantı uğurludur · ${Math.round(elapsed)} ms`);
    } catch (err) { updateStatus('Bağlantı yoxdur'); toast(`Bağlantı xətası: ${err.message}`,'error'); }
  }
  async function ping() {
    if (state.demo) { updateStatus('Demo aktiv',false,null,true); return; }
    if (state.mode === 'bluetooth') { updateStatus(state.bluetoothConnected?'Bluetooth qoşulub':'Bluetooth ayrılıb',state.bluetoothConnected); return; }
    if (state.mode === 'ble') { updateStatus(state.bleCharacteristic?'BLE qoşulub':'BLE ayrılıb',!!state.bleCharacteristic); return; }
    try {
      const start=performance.now(); const r=await fetch(`${endpoint()}/ping`,{signal:AbortSignal.timeout(1800),cache:'no-store'});
      if(!r.ok) throw new Error('offline'); const data=await r.json(); if(!data.ok) throw new Error('offline');
      updateStatus('PC bağlantısı aktiv',true,performance.now()-start);
    } catch (_) { updateStatus('Bağlantı yoxdur'); }
  }
  function startPings() { clearInterval(state.pingTimer); ping(); state.pingTimer=setInterval(ping,3500); }
  function renderShortcuts() {
    const list=$('#shortcutList'); list.innerHTML='';
    Object.keys(DEFAULTS).forEach(action => {
      const row=document.createElement('div'); row.className='shortcut-row';
      const name=document.createElement('span'); name.className='shortcut-name'; name.textContent=LABELS[action];
      const input=document.createElement('input'); input.className='shortcut-input'; input.value=state.shortcuts[action]; input.setAttribute('aria-label',`${LABELS[action]} qısayolu`);
      input.addEventListener('change',()=>{const v=input.value.trim(); if(!v || !/^[a-zA-Z0-9]+(\s*\+\s*[a-zA-Z0-9]+)*$/.test(v)){input.value=state.shortcuts[action];toast('Qısayol formatı yanlışdır. Məsələn: Ctrl+Shift+M');return;} state.shortcuts[action]=v.split('+').map(x=>x.trim()).join('+');saveSettings();input.value=state.shortcuts[action];});
      const test=document.createElement('button'); test.className='test-shortcut'; test.textContent='TEST'; test.addEventListener('click',async()=>{try{await send(action,action==='ptt'?{state:'down'}:{}); if(action==='ptt') setTimeout(()=>send('ptt',{state:'up'}).catch(e=>toast(e.message)),450); toast(`${LABELS[action]} test əmri göndərildi.`);}catch(err){toast(err.message);}});
      row.append(name,input,test);list.append(row);
    });
  }
  function setLayout() { document.body.classList.toggle('landscape-mode',state.landscape); $('#rotateButton').textContent=state.landscape?'↻ Şaquli görünüş':'↻ Stream Deck görünüşü'; saveSettings(); }

  $$('.deck-button').forEach(button=>button.addEventListener('click',async()=>{
    const action=button.dataset.action;
    try {
      await send(action);
      if(action==='disconnect'){state.flags={mute:false,deafen:false,camera:false,stream:false,soundboard:false}; $$('.deck-button').forEach(b=>b.classList.remove('active')); toast('Kanaldan çıx əmri göndərildi.'); return;}
      state.flags[action]=!state.flags[action];button.classList.toggle('active',state.flags[action]);
      const stateText=button.querySelector('.button-state'); if(stateText) stateText.textContent=state.flags[action]?'ON':'OFF';
      toast(`${LABELS[action]} əmri göndərildi.`);
    }catch(err){toast(err.message,'error');}
  }));

  const ptt=$('#pttButton');
  ptt.addEventListener('pointerdown',e=>{
    if(e.button!==undefined && e.button!==0)return;
    e.preventDefault(); ptt.setPointerCapture?.(e.pointerId); state.pointerId=e.pointerId;
    if(state.locked){ if(state.pttLocked){state.pttLocked=false;sendPtt('up');} else {state.pttLocked=true;sendPtt('down');} }
    else sendPtt('down');
  });
  const releasePtt=()=>{if(state.locked){return;}if(state.pttDown)sendPtt('up');};
  ptt.addEventListener('pointerup',releasePtt);ptt.addEventListener('pointercancel',releasePtt);ptt.addEventListener('lostpointercapture',releasePtt);
  window.addEventListener('blur',()=>{if(!state.locked && state.pttDown)sendPtt('up');});
  document.addEventListener('visibilitychange',()=>{if(document.hidden && !state.locked && state.pttDown)sendPtt('up');});

  $('#settingsOpen').addEventListener('click',()=>{modal.hidden=false;}); $('#settingsClose').addEventListener('click',()=>{modal.hidden=true;});
  modal.addEventListener('click',e=>{if(e.target===modal)modal.hidden=true;});
  $$('.tab').forEach(tab=>tab.addEventListener('click',()=>{$$('.tab').forEach(t=>t.classList.toggle('active',t===tab));$$('.tab-content').forEach(c=>{const active=c.id===`tab-${tab.dataset.tab}`;c.hidden=!active;c.classList.toggle('active',active);});}));
  $('#connectionMode').value=state.mode;$('#pcHost').value=state.host;$('#pcPort').value=state.port;$('#receiverToken').value=state.token;$('#demoMode').checked=state.demo;$('#pttLock').checked=state.locked;
  ['connectionMode','pcHost','pcPort','receiverToken','demoMode','pttLock'].forEach(id=>$('#'+id).addEventListener('change',()=>{
    state.mode=$('#connectionMode').value;state.host=$('#pcHost').value.trim();state.port=$('#pcPort').value;state.token=$('#receiverToken').value.trim();state.demo=$('#demoMode').checked;state.locked=$('#pttLock').checked;saveSettings();startPings();
  }));
  $('#pttLock').addEventListener('change',()=>{if(state.pttDown){state.pttLocked=false;sendPtt('up');} });
  $('#usbQuickFill').addEventListener('click',()=>{$('#pcHost').value='127.0.0.1';$('#connectionMode').value='usb';state.host='127.0.0.1';state.mode='usb';saveSettings();toast('USB Reverse üçün host 127.0.0.1 seçildi.');});
  $('#testConnection').addEventListener('click',testConnection);$('#rotateButton').addEventListener('click',()=>{state.landscape=!state.landscape;setLayout();});
  $('#resetShortcuts').addEventListener('click',()=>{state.shortcuts={...DEFAULTS};saveSettings();renderShortcuts();toast('Qısayollar standart dəyərlərə qaytarıldı.');});

  function bridgeAvailable(){return !!(window.AndroidBridge && typeof AndroidBridge.getPairedDevices==='function');}
  function loadPairedDevices(){
    const container=$('#pairedDevices'); container.innerHTML='';
    if(!bridgeAvailable()){container.innerHTML='<p class="empty-state">Cütləşdirilmiş cihazlar yalnız Android APK daxilində görünür.</p>';return;}
    try{
      const raw=AndroidBridge.getPairedDevices();state.paired=JSON.parse(raw||'[]');
      if(!state.paired.length){container.innerHTML='<p class="empty-state">Cütləşdirilmiş cihaz tapılmadı. Android Bluetooth ayarlarından PC-ni cütləşdirin.</p>';return;}
      state.paired.forEach((device,index)=>{const label=document.createElement('label');label.className='device-option'+(state.selectedAddress===device.address?' selected':'');const radio=document.createElement('input');radio.type='radio';radio.name='btdevice';radio.value=device.address;radio.checked=state.selectedAddress===device.address;const name=document.createElement('span');name.textContent=`${device.name||'Bluetooth device'} · ${device.address}`;label.append(radio,name);label.addEventListener('click',()=>{state.selectedAddress=device.address;$$('.device-option',container).forEach(n=>n.classList.remove('selected'));label.classList.add('selected');});container.append(label);});
    }catch(err){container.innerHTML='<p class="empty-state">Bluetooth siyahısı oxunmadı. İcazəni yoxlayın.</p>';}
  }
  $('#refreshPaired').addEventListener('click',()=>{if(bridgeAvailable()&&AndroidBridge.requestBluetoothPermission)AndroidBridge.requestBluetoothPermission();setTimeout(loadPairedDevices,250);});
  $('#btConnect').addEventListener('click',()=>{if(!bridgeAvailable()){toast('Bluetooth Classic üçün Android APK istifadə edin.');return;}if(!state.selectedAddress){toast('Əvvəl cihaz seçin.');return;}try{const ok=AndroidBridge.connectBluetooth(state.selectedAddress);if(ok){state.bluetoothConnected=true;state.mode='bluetooth';$('#connectionMode').value='bluetooth';saveSettings();updateStatus('Bluetooth qoşulub',true);toast('Bluetooth bağlantısı quruldu.');}else toast('Bluetooth qoşulması alınmadı.');}catch(err){toast('Bluetooth: '+err.message);}});
  $('#btDisconnect').addEventListener('click',()=>{try{if(bridgeAvailable())AndroidBridge.disconnectBluetooth();state.bluetoothConnected=false;updateStatus('Bluetooth ayrılıb');toast('Bluetooth bağlantısı kəsildi.');}catch(err){toast(err.message);}});

  async function sendBle(payload){if(!state.bleCharacteristic)throw new Error('BLE cihazına qoşulmayıb.');const bytes=new TextEncoder().encode(JSON.stringify(payload)+'\n');if(state.bleCharacteristic.writeValueWithoutResponse)await state.bleCharacteristic.writeValueWithoutResponse(bytes);else await state.bleCharacteristic.writeValue(bytes);return {ok:true};}
  $('#bleConnect').addEventListener('click',async()=>{
    if(!navigator.bluetooth){toast('Bu brauzer Web Bluetooth dəstəkləmir. Chrome/Edge istifadə edin.');return;}
    try{const device=await navigator.bluetooth.requestDevice({filters:[{services:[BLE_SERVICE]}]});state.bleDevice=device;device.addEventListener('gattserverdisconnected',()=>{state.bleCharacteristic=null;updateStatus('BLE ayrılıb');});const server=await device.gatt.connect();const service=await server.getPrimaryService(BLE_SERVICE);state.bleCharacteristic=await service.getCharacteristic(BLE_CHARACTERISTIC);state.mode='ble';$('#connectionMode').value='ble';saveSettings();updateStatus('BLE qoşulub',true);toast('BLE GATT bağlantısı quruldu.');}
    catch(err){toast('BLE: '+err.message);}
  });

  renderShortcuts();setLayout();updateStatus(state.demo?'Demo aktiv':'Bağlantı yoxdur',false,null,state.demo);startPings();
  if('serviceWorker' in navigator && location.protocol!=='file:')navigator.serviceWorker.register('sw.js').catch(()=>{});
})();
