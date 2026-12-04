const MAX_FILE_SIZE_BYTES = 30 * 1024 * 1024;
const ALLOWED_VIDEO_EXTS = ['.mp4', '.mov', '.webm'];
const SESSION_STORAGE_KEY = 'wa_sticker_session_id';
const PHONE_STORAGE_KEY = 'wa_sticker_last_phone';
const CC_STORAGE_KEY = 'wa_sticker_last_cc';

const els = {
  statusBadge: document.getElementById('statusBadge'),
  statusText: document.getElementById('statusText'),
  logoutBtn: document.getElementById('logoutBtn'),
  reconnectBtn: document.getElementById('reconnectBtn'),
  connectionErrorBox: document.getElementById('connectionErrorBox'),
  connectedView: document.getElementById('connectedView'),
  connectedName: document.getElementById('connectedName'),
  connectedPhone: document.getElementById('connectedPhone'),
  authView: document.getElementById('authView'),
  tabQr: document.getElementById('tabQr'),
  tabPair: document.getElementById('tabPair'),
  panelQr: document.getElementById('panelQr'),
  panelPair: document.getElementById('panelPair'),
  qrPlaceholder: document.getElementById('qrPlaceholder'),
  qrImage: document.getElementById('qrImage'),
  pairForm: document.getElementById('pairForm'),
  pairCountrySelect: document.getElementById('pairCountrySelect'),
  pairPhoneInput: document.getElementById('pairPhoneInput'),
  pairBtn: document.getElementById('pairBtn'),
  pairingCodeBox: document.getElementById('pairingCodeBox'),
  pairingCodeValue: document.getElementById('pairingCodeValue'),
  targetOtherTab: document.getElementById('targetOtherTab'),
  targetSelfTab: document.getElementById('targetSelfTab'),
  targetPhoneWrap: document.getElementById('targetPhoneWrap'),
  targetSelfNote: document.getElementById('targetSelfNote'),
  recipientCountrySelect: document.getElementById('recipientCountrySelect'),
  recipientPhoneInput: document.getElementById('recipientPhoneInput'),
  modeVideoTab: document.getElementById('modeVideoTab'),
  modeImageAudioTab: document.getElementById('modeImageAudioTab'),
  videoModePanel: document.getElementById('videoModePanel'),
  imageAudioModePanel: document.getElementById('imageAudioModePanel'),
  dropZone: document.getElementById('dropZone'),
  videoInput: document.getElementById('videoInput'),
  videoEditor: document.getElementById('videoEditor'),
  videoFileName: document.getElementById('videoFileName'),
  changeVideoBtn: document.getElementById('changeVideoBtn'),
  videoPreview: document.getElementById('videoPreview'),
  startTimeInput: document.getElementById('startTimeInput'),
  startTimeReadout: document.getElementById('startTimeReadout'),
  durationSlider: document.getElementById('durationSlider'),
  durationReadout: document.getElementById('durationReadout'),
  includeAudioToggle: document.getElementById('includeAudioToggle'),
  imageFileInput: document.getElementById('imageFileInput'),
  audioFileInput: document.getElementById('audioFileInput'),
  sendStickerBtn: document.getElementById('sendStickerBtn'),
  submitSpinner: document.getElementById('submitSpinner'),
  submitBtnText: document.getElementById('submitBtnText'),
  errorBox: document.getElementById('errorBox'),
  resultSection: document.getElementById('resultSection'),
  resultTypeChip: document.getElementById('resultTypeChip'),
  resultWebpPreview: document.getElementById('resultWebpPreview'),
  resultPhone: document.getElementById('resultPhone'),
  resultAudioWrap: document.getElementById('resultAudioWrap'),
  resultAudioPreview: document.getElementById('resultAudioPreview'),
  resultMetaText: document.getElementById('resultMetaText')
};

let sessionId = localStorage.getItem(SESSION_STORAGE_KEY) || '';
let waConnected = false;
let sendToSelf = false;
let activeMode = 'video';
let selectedVideo = null;
let currentVideoUrl = null;
let programmaticSeek = false;

const savedCc = localStorage.getItem(CC_STORAGE_KEY);
if (savedCc !== null) {
  els.recipientCountrySelect.value = savedCc;
}
const savedPhone = localStorage.getItem(PHONE_STORAGE_KEY);
if (savedPhone) {
  els.recipientPhoneInput.value = savedPhone;
}

els.recipientCountrySelect.addEventListener('change', () => {
  localStorage.setItem(CC_STORAGE_KEY, els.recipientCountrySelect.value);
});
els.recipientPhoneInput.addEventListener('input', () => {
  localStorage.setItem(PHONE_STORAGE_KEY, els.recipientPhoneInput.value.trim());
});

function sessionHeaders(extra = {}) {
  return sessionId ? { ...extra, 'x-session-id': sessionId } : extra;
}

function setAuthTab(mode) {
  const isQr = mode === 'qr';
  els.tabQr.classList.toggle('active', isQr);
  els.tabPair.classList.toggle('active', !isQr);
  els.tabQr.setAttribute('aria-selected', String(isQr));
  els.tabPair.setAttribute('aria-selected', String(!isQr));
  els.panelQr.classList.toggle('hidden', !isQr);
  els.panelPair.classList.toggle('hidden', isQr);
}

els.tabQr.addEventListener('click', () => setAuthTab('qr'));
els.tabPair.addEventListener('click', () => setAuthTab('pair'));

function setTargetMode(toSelf) {
  sendToSelf = toSelf;
  els.targetOtherTab.classList.toggle('active', !toSelf);
  els.targetSelfTab.classList.toggle('active', toSelf);
  els.targetOtherTab.setAttribute('aria-selected', String(!toSelf));
  els.targetSelfTab.setAttribute('aria-selected', String(toSelf));
  els.targetPhoneWrap.classList.toggle('hidden', toSelf);
  els.targetSelfNote.classList.toggle('hidden', !toSelf);
}

els.targetOtherTab.addEventListener('click', () => setTargetMode(false));
els.targetSelfTab.addEventListener('click', () => setTargetMode(true));

function switchMediaMode(mode) {
  activeMode = mode;
  const isVideo = mode === 'video';
  els.modeVideoTab.classList.toggle('active', isVideo);
  els.modeImageAudioTab.classList.toggle('active', !isVideo);
  els.modeVideoTab.setAttribute('aria-selected', String(isVideo));
  els.modeImageAudioTab.setAttribute('aria-selected', String(!isVideo));
  els.videoModePanel.classList.toggle('hidden', !isVideo);
  els.imageAudioModePanel.classList.toggle('hidden', isVideo);
  clearError();
}

els.modeVideoTab.addEventListener('click', () => switchMediaMode('video'));
els.modeImageAudioTab.addEventListener('click', () => switchMediaMode('imageAudio'));

function showError(msg) {
  els.errorBox.textContent = msg;
  els.errorBox.classList.remove('hidden');
}

function clearError() {
  els.errorBox.textContent = '';
  els.errorBox.classList.add('hidden');
}

function getStatusLabel(status) {
  switch (status) {
    case 'connected':
      return 'حسابك متصل';
    case 'qr':
      return 'بانتظار مسح رمز QR';
    case 'pairing':
      return 'بانتظار إدخال رمز الاقتران';
    case 'connecting':
      return 'جاري الاتصال بواتساب...';
    case 'error':
      return 'تعذر الاتصال';
    default:
      return 'غير متصل';
  }
}

function renderStatus(data) {
  if (data.sessionId && data.sessionId !== sessionId) {
    sessionId = data.sessionId;
    localStorage.setItem(SESSION_STORAGE_KEY, sessionId);
  }

  const st = data.status || 'disconnected';
  waConnected = st === 'connected';

  els.statusBadge.className = `status-badge status-${st}`;
  els.statusText.textContent = getStatusLabel(st);

  els.logoutBtn.classList.toggle('hidden', !waConnected);
  els.connectedView.classList.toggle('hidden', !waConnected);
  els.authView.classList.toggle('hidden', waConnected);

  if (waConnected && data.user) {
    els.connectedName.textContent = data.user.name || 'حسابي';
    els.connectedPhone.textContent = data.user.phone ? `+${data.user.phone}` : data.user.id || '';
  }

  if (data.lastError) {
    els.connectionErrorBox.textContent = data.lastError;
    els.connectionErrorBox.classList.remove('hidden');
  } else {
    els.connectionErrorBox.classList.add('hidden');
  }

  if (data.qrCodeDataUrl) {
    els.qrImage.src = data.qrCodeDataUrl;
    els.qrImage.classList.remove('hidden');
    els.qrPlaceholder.classList.add('hidden');
  } else {
    els.qrImage.classList.add('hidden');
    els.qrPlaceholder.classList.remove('hidden');
  }

  if (data.pairingCode) {
    els.pairingCodeValue.textContent = data.pairingCode;
    els.pairingCodeBox.classList.remove('hidden');
  } else {
    els.pairingCodeBox.classList.add('hidden');
  }
}

async function fetchStatus() {
  try {
    const res = await fetch('/api/status', {
      headers: sessionHeaders(),
      cache: 'no-store'
    });
    if (!res.ok) return;
    renderStatus(await res.json());
  } catch {
    // Ignore transient polling failures
  }
}

els.pairForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const phoneNumber = els.pairPhoneInput.value.trim();
  if (!phoneNumber) return;

  els.pairBtn.disabled = true;
  els.pairBtn.textContent = '...';
  els.connectionErrorBox.classList.add('hidden');

  try {
    const res = await fetch('/api/pair', {
      method: 'POST',
      headers: sessionHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        phoneNumber,
        countryCode: els.pairCountrySelect.value
      })
    });
    const data = await res.json();
    if (!res.ok || !data.ok) {
      throw new Error(data.error || 'تعذر طلب رمز الاقتران.');
    }
    if (data.sessionId) {
      sessionId = data.sessionId;
      localStorage.setItem(SESSION_STORAGE_KEY, sessionId);
    }
    els.pairingCodeValue.textContent = data.pairingCode;
    els.pairingCodeBox.classList.remove('hidden');
    await fetchStatus();
  } catch (err) {
    els.connectionErrorBox.textContent = err.message;
    els.connectionErrorBox.classList.remove('hidden');
  } finally {
    els.pairBtn.disabled = false;
    els.pairBtn.textContent = 'طلب';
  }
});

els.reconnectBtn.addEventListener('click', async () => {
  els.reconnectBtn.disabled = true;
  try {
    await fetch('/api/reconnect', { method: 'POST', headers: sessionHeaders() });
    await fetchStatus();
  } finally {
    els.reconnectBtn.disabled = false;
  }
});

els.logoutBtn.addEventListener('click', async () => {
  els.logoutBtn.disabled = true;
  els.logoutBtn.textContent = 'جاري الخروج...';
  try {
    await fetch('/api/logout', { method: 'POST', headers: sessionHeaders() });
    await fetchStatus();
  } finally {
    els.logoutBtn.disabled = false;
    els.logoutBtn.textContent = 'تسجيل الخروج';
  }
});

function loadVideoFile(file) {
  clearError();
  if (!file) return;

  const lower = (file.name || '').toLowerCase();
  const validExt = ALLOWED_VIDEO_EXTS.some((ext) => lower.endsWith(ext));
  const validMime = ['video/mp4', 'video/quicktime', 'video/webm'].includes(file.type);

  if (!validExt && !validMime) {
    showError('صيغة الفيديو غير مدعومة. الصيغ المسموحة هي MP4 و MOV و WebM.');
    return;
  }

  if (file.size > MAX_FILE_SIZE_BYTES) {
    showError('حجم الفيديو يتجاوز الحد الأقصى المسموح به (30 ميجابايت).');
    return;
  }

  selectedVideo = file;
  if (currentVideoUrl) URL.revokeObjectURL(currentVideoUrl);
  currentVideoUrl = URL.createObjectURL(file);

  els.videoPreview.src = currentVideoUrl;
  els.videoFileName.textContent = `${file.name} (${(file.size / (1024 * 1024)).toFixed(2)} MB)`;
  els.startTimeInput.value = '0';
  els.startTimeReadout.textContent = '0.0s';

  els.dropZone.classList.add('hidden');
  els.videoEditor.classList.remove('hidden');
}

els.dropZone.addEventListener('click', () => els.videoInput.click());
els.dropZone.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault();
    els.videoInput.click();
  }
});
els.changeVideoBtn.addEventListener('click', () => els.videoInput.click());

els.videoInput.addEventListener('change', (e) => {
  const file = e.target.files?.[0];
  if (file) loadVideoFile(file);
  els.videoInput.value = '';
});

els.dropZone.addEventListener('dragover', (e) => {
  e.preventDefault();
  els.dropZone.classList.add('drag-over');
});
els.dropZone.addEventListener('dragleave', () => {
  els.dropZone.classList.remove('drag-over');
});
els.dropZone.addEventListener('drop', (e) => {
  e.preventDefault();
  els.dropZone.classList.remove('drag-over');
  const file = e.dataTransfer?.files?.[0];
  if (file) loadVideoFile(file);
});

els.videoPreview.addEventListener('loadedmetadata', () => {
  if (Number.isFinite(els.videoPreview.duration)) {
    els.startTimeInput.max = els.videoPreview.duration.toFixed(1);
  }
});

els.videoPreview.addEventListener('seeked', () => {
  if (programmaticSeek) {
    programmaticSeek = false;
    return;
  }
  const t = Number(els.videoPreview.currentTime || 0).toFixed(1);
  els.startTimeInput.value = t;
  els.startTimeReadout.textContent = `${t}s`;
});

els.startTimeInput.addEventListener('input', () => {
  const parsed = Number.parseFloat(els.startTimeInput.value);
  const val = Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
  els.startTimeReadout.textContent = `${val.toFixed(1)}s`;
  if (Number.isFinite(els.videoPreview.duration)) {
    programmaticSeek = true;
    els.videoPreview.currentTime = Math.min(val, els.videoPreview.duration);
  }
});

els.durationSlider.addEventListener('input', () => {
  const val = Number.parseFloat(els.durationSlider.value || '3');
  els.durationReadout.textContent = `${val.toFixed(1)}s`;
});

els.sendStickerBtn.addEventListener('click', async () => {
  clearError();
  els.resultSection.classList.add('hidden');

  if (!waConnected) {
    showError('اربط حسابك على واتساب أولاً من المربع الجانبي (QR أو رمز الاقتران).');
    return;
  }

  const phoneNumber = els.recipientPhoneInput.value.trim();
  if (!sendToSelf && !phoneNumber) {
    showError('يرجى إدخال رقم الواتساب المستلم أو اختيار "إرسال لنفسي".');
    els.recipientPhoneInput.focus();
    return;
  }

  const formData = new FormData();
  formData.append('toSelf', String(sendToSelf));
  formData.append('phoneNumber', phoneNumber);
  formData.append('countryCode', els.recipientCountrySelect.value);

  if (activeMode === 'video') {
    if (!selectedVideo) {
      showError('يرجى اختيار ملف فيديو أولاً.');
      return;
    }
    formData.append('video', selectedVideo);
    formData.append('startTime', els.startTimeInput.value || '0');
    formData.append('duration', els.durationSlider.value || '3');
    formData.append('includeAudio', String(els.includeAudioToggle.checked));
  } else {
    const imgFile = els.imageFileInput.files?.[0];
    const audFile = els.audioFileInput.files?.[0];
    if (!imgFile || !audFile) {
      showError('يرجى اختيار ملف الصورة وملف الصوت معاً.');
      return;
    }
    if (imgFile.size > MAX_FILE_SIZE_BYTES || audFile.size > MAX_FILE_SIZE_BYTES) {
      showError('حجم الملف يتجاوز 30 ميجابايت.');
      return;
    }
    formData.append('image', imgFile);
    formData.append('audio', audFile);
  }

  els.sendStickerBtn.disabled = true;
  els.submitSpinner.classList.remove('hidden');
  els.submitBtnText.textContent = 'جاري التحويل والإرسال...';

  try {
    const res = await fetch('/api/send-sticker', {
      method: 'POST',
      headers: sessionHeaders(),
      body: formData
    });
    const data = await res.json();
    if (!res.ok || !data.ok) {
      throw new Error(data.error || 'تعذر تحويل أو إرسال الملصق.');
    }

    els.resultPhone.textContent = data.phone ? `+${data.phone}` : 'مراسلة نفسك';
    els.resultWebpPreview.src = data.previewDataUrl;
    els.resultTypeChip.textContent = data.isSoundSticker ? 'ملصق صوتي (Sound Sticker)' : 'ملصق متحرك';

    if (data.hasAudio && data.audioDataUrl) {
      els.resultAudioPreview.src = data.audioDataUrl;
      els.resultAudioWrap.classList.remove('hidden');
    } else {
      els.resultAudioPreview.removeAttribute('src');
      els.resultAudioWrap.classList.add('hidden');
    }

    const parts = [`حجم الملصق: ${data.sizeKB} KB`, `المدة: ${data.duration}s`];
    if (data.hasAudio) {
      parts.push(`حجم الصوت (Opus): ${data.audioSizeKB} KB`);
    } else if (activeMode === 'video' && els.includeAudioToggle.checked && !data.sourceHasAudio) {
      parts.push('الفيديو بدون صوت، تم إرساله كملصق متحرك');
    }
    els.resultMetaText.textContent = parts.join(' • ');

    els.resultSection.classList.remove('hidden');
    els.resultSection.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  } catch (err) {
    showError(err.message);
  } finally {
    els.sendStickerBtn.disabled = false;
    els.submitSpinner.classList.add('hidden');
    els.submitBtnText.textContent = 'تحويل وإرسال على واتساب';
  }
});

fetchStatus();
setInterval(fetchStatus, 2500);
