const MAX_FILE_BYTES = 30 * 1024 * 1024;
const MAX_DURATION_SEC = 10;
const MIN_DURATION_SEC = 0.5;
const LAST_RECIPIENT_KEY = 'juba_last_recipient';

const els = {
  pinOverlay: document.getElementById('pinOverlay'),
  pinForm: document.getElementById('pinForm'),
  pinInput: document.getElementById('pinInput'),
  pinSubmitBtn: document.getElementById('pinSubmitBtn'),
  pinErrorBanner: document.getElementById('pinErrorBanner'),
  pinErrorText: document.getElementById('pinErrorText'),

  statusBadge: document.getElementById('statusBadge'),
  statusWave: document.getElementById('statusWave'),
  statusConnectedDot: document.getElementById('statusConnectedDot'),
  statusText: document.getElementById('statusText'),
  logoutBtn: document.getElementById('logoutBtn'),

  pairCard: document.getElementById('pairCard'),
  reconnectBtn: document.getElementById('reconnectBtn'),
  tabQr: document.getElementById('tabQr'),
  tabPhone: document.getElementById('tabPhone'),
  qrPanel: document.getElementById('qrPanel'),
  phonePanel: document.getElementById('phonePanel'),
  qrLoadingWave: document.getElementById('qrLoadingWave'),
  qrImage: document.getElementById('qrImage'),
  pairForm: document.getElementById('pairForm'),
  pairCountrySelect: document.getElementById('pairCountrySelect'),
  pairPhoneInput: document.getElementById('pairPhoneInput'),
  pairBtn: document.getElementById('pairBtn'),
  pairIdleText: document.getElementById('pairIdleText'),
  pairWave: document.getElementById('pairWave'),
  pairCodePanel: document.getElementById('pairCodePanel'),
  pairCodeValue: document.getElementById('pairCodeValue'),
  pairErrorBanner: document.getElementById('pairErrorBanner'),
  pairErrorText: document.getElementById('pairErrorText'),

  dropzone: document.getElementById('dropzone'),
  videoInput: document.getElementById('videoInput'),
  changeVideoBtn: document.getElementById('changeVideoBtn'),
  filePill: document.getElementById('filePill'),
  fileName: document.getElementById('fileName'),
  fileSize: document.getElementById('fileSize'),

  trimBlock: document.getElementById('trimBlock'),
  trimTrack: document.getElementById('trimTrack'),
  trimSelection: document.getElementById('trimSelection'),
  trimPlayhead: document.getElementById('trimPlayhead'),
  startHandle: document.getElementById('startHandle'),
  endHandle: document.getElementById('endHandle'),
  trimStartReadout: document.getElementById('trimStartReadout'),
  trimDurationReadout: document.getElementById('trimDurationReadout'),
  trimEndReadout: document.getElementById('trimEndReadout'),

  recipientSelect: document.getElementById('recipientSelect'),
  deleteContactBtn: document.getElementById('deleteContactBtn'),
  newRecipientFields: document.getElementById('newRecipientFields'),
  recipientCountrySelect: document.getElementById('recipientCountrySelect'),
  recipientPhoneInput: document.getElementById('recipientPhoneInput'),
  saveContactCheck: document.getElementById('saveContactCheck'),
  contactNameInput: document.getElementById('contactNameInput'),

  soundToggle: document.getElementById('soundToggle'),
  soundOnIcon: document.getElementById('soundOnIcon'),
  soundOffIcon: document.getElementById('soundOffIcon'),
  soundToggleSub: document.getElementById('soundToggleSub'),

  sendBtn: document.getElementById('sendBtn'),
  sendIdleLabel: document.getElementById('sendIdleLabel'),
  sendWaveLabel: document.getElementById('sendWaveLabel'),
  errorBanner: document.getElementById('errorBanner'),
  errorText: document.getElementById('errorText'),

  stageTitleText: document.getElementById('stageTitleText'),
  stageMeta: document.getElementById('stageMeta'),
  livePreviewWrap: document.getElementById('livePreviewWrap'),
  emptyStage: document.getElementById('emptyStage'),
  previewVideo: document.getElementById('previewVideo'),
  autoplayPrompt: document.getElementById('autoplayPrompt'),
  unblockAudioBtn: document.getElementById('unblockAudioBtn'),
  playbackBar: document.getElementById('playbackBar'),
  playPauseBtn: document.getElementById('playPauseBtn'),
  playIcon: document.getElementById('playIcon'),
  pauseIcon: document.getElementById('pauseIcon'),
  currentTimeLabel: document.getElementById('currentTimeLabel'),
  clipRangeLabel: document.getElementById('clipRangeLabel'),

  resultWrap: document.getElementById('resultWrap'),
  resultRecipientLabel: document.getElementById('resultRecipientLabel'),
  successBannerText: document.getElementById('successBannerText'),
  backToEditBtn: document.getElementById('backToEditBtn'),
  sendAnotherBtn: document.getElementById('sendAnotherBtn'),
  resultStickerImg: document.getElementById('resultStickerImg'),
  resultSoundBadge: document.getElementById('resultSoundBadge')
};

const state = {
  authenticated: true,
  waStatus: 'connecting',
  contacts: [],
  selectedFile: null,
  videoObjectUrl: null,
  videoDuration: 0,
  trimStart: 0,
  trimEnd: 0,
  soundEnabled: true,
  isSending: false,
  activeHandle: null,
  rafId: null,
  statusTimer: null
};

function formatTimecode(sec) {
  const safe = Math.max(0, Number.isFinite(sec) ? sec : 0);
  const mins = Math.floor(safe / 60);
  const rem = safe - mins * 60;
  const whole = Math.floor(rem);
  const tenths = Math.floor((rem - whole) * 10);
  return `${String(mins).padStart(2, '0')}:${String(whole).padStart(2, '0')}.${tenths}`;
}

function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(1)} KB`;
  return `${(kb / 1024).toFixed(2)} MB`;
}

function showError(msg) {
  els.errorText.textContent = msg;
  els.errorBanner.classList.remove('hidden');
}

function clearError() {
  els.errorText.textContent = '';
  els.errorBanner.classList.add('hidden');
}

function showPairError(msg) {
  els.pairErrorText.textContent = msg;
  els.pairErrorBanner.classList.remove('hidden');
}

function clearPairError() {
  els.pairErrorText.textContent = '';
  els.pairErrorBanner.classList.add('hidden');
}

function showPinLock(errorMsg = '') {
  state.authenticated = false;
  els.pinOverlay.classList.remove('hidden');
  if (errorMsg) {
    els.pinErrorText.textContent = errorMsg;
    els.pinErrorBanner.classList.remove('hidden');
  } else {
    els.pinErrorBanner.classList.add('hidden');
  }
  els.pinInput.focus();
}

function hidePinLock() {
  state.authenticated = true;
  els.pinOverlay.classList.add('hidden');
  els.pinErrorBanner.classList.add('hidden');
  els.pinInput.value = '';
}

function updateSendButtonState() {
  els.sendBtn.disabled = !state.selectedFile || state.videoDuration <= 0 || state.isSending;
}

function setSendingUI(sending) {
  state.isSending = sending;
  els.sendIdleLabel.classList.toggle('hidden', sending);
  els.sendWaveLabel.classList.toggle('hidden', !sending);
  updateSendButtonState();
}

// Pairing tab toggle (QR default, Phone secondary)
function setPairTab(mode) {
  const isQr = mode === 'qr';
  els.tabQr.classList.toggle('is-active', isQr);
  els.tabPhone.classList.toggle('is-active', !isQr);
  els.tabQr.setAttribute('aria-selected', String(isQr));
  els.tabPhone.setAttribute('aria-selected', String(!isQr));
  els.qrPanel.classList.toggle('hidden', !isQr);
  els.phonePanel.classList.toggle('hidden', isQr);
}

els.tabQr.addEventListener('click', () => setPairTab('qr'));
els.tabPhone.addEventListener('click', () => setPairTab('phone'));

// Saved recipients dropdown
function renderRecipientsDropdown(preferredValue = null) {
  const previous = preferredValue ?? els.recipientSelect.value ?? localStorage.getItem(LAST_RECIPIENT_KEY) ?? 'self';
  els.recipientSelect.innerHTML = '';

  const selfOpt = document.createElement('option');
  selfOpt.value = 'self';
  selfOpt.textContent = 'رسائل لنفسي';
  els.recipientSelect.appendChild(selfOpt);

  for (const c of state.contacts) {
    const opt = document.createElement('option');
    opt.value = `contact:${c.id}`;
    const prefix = c.countryCode ? `+${c.countryCode}` : '';
    opt.textContent = `${c.name} (${prefix}${c.phone})`;
    els.recipientSelect.appendChild(opt);
  }

  const newOpt = document.createElement('option');
  newOpt.value = 'new';
  newOpt.textContent = 'رقم جديد...';
  els.recipientSelect.appendChild(newOpt);

  const hasPrevious = [...els.recipientSelect.options].some((o) => o.value === previous);
  els.recipientSelect.value = hasPrevious ? previous : 'self';
  syncRecipientUI();
}

function syncRecipientUI() {
  const val = els.recipientSelect.value;
  const isNew = val === 'new';
  const isSaved = val.startsWith('contact:');

  els.newRecipientFields.classList.toggle('hidden', !isNew);
  els.deleteContactBtn.classList.toggle('hidden', !isSaved);
  if (!isNew) {
    localStorage.setItem(LAST_RECIPIENT_KEY, val);
  }
}

els.recipientSelect.addEventListener('change', syncRecipientUI);

els.saveContactCheck.addEventListener('change', () => {
  els.contactNameInput.classList.toggle('hidden', !els.saveContactCheck.checked);
  if (els.saveContactCheck.checked) {
    els.contactNameInput.focus();
  }
});

async function loadContacts() {
  try {
    const res = await fetch('/api/contacts', { cache: 'no-store' });
    if (res.status === 401) {
      showPinLock();
      return;
    }
    if (!res.ok) return;
    const data = await res.json();
    state.contacts = Array.isArray(data.contacts) ? data.contacts : [];
    renderRecipientsDropdown(localStorage.getItem(LAST_RECIPIENT_KEY) || 'self');
  } catch {
    // Keep default options when offline
  }
}

els.deleteContactBtn.addEventListener('click', async () => {
  const val = els.recipientSelect.value;
  if (!val.startsWith('contact:')) return;
  const id = val.slice('contact:'.length);
  try {
    const res = await fetch(`/api/contacts/${encodeURIComponent(id)}`, { method: 'DELETE' });
    if (res.status === 401) {
      showPinLock();
      return;
    }
    if (!res.ok) return;
    state.contacts = state.contacts.filter((c) => c.id !== id);
    localStorage.setItem(LAST_RECIPIENT_KEY, 'self');
    renderRecipientsDropdown('self');
  } catch {
    showError('تعذر حذف جهة الاتصال.');
  }
});

// Connection status & pairing
function renderConnectionStatus(data) {
  const st = data.status || 'disconnected';
  state.waStatus = st;

  const isConnected = st === 'connected';
  els.statusBadge.classList.toggle('is-ready', isConnected);
  els.statusBadge.classList.toggle('is-error', st === 'error');
  els.statusWave.classList.toggle('hidden', isConnected || st === 'error');
  els.statusConnectedDot.classList.toggle('hidden', !isConnected);
  els.logoutBtn.classList.toggle('hidden', !isConnected);

  if (isConnected) {
    const phone = data.user?.phone ? ` (+${data.user.phone})` : '';
    els.statusText.textContent = `متصل${phone}`;
    els.pairCard.classList.add('hidden');
    els.pairCodePanel.classList.add('hidden');
    clearPairError();
  } else {
    els.statusText.textContent =
      st === 'qr' ? 'امسح رمز QR' :
      st === 'pairing' ? 'أدخل رمز الاقتران' :
      st === 'connecting' ? 'جاري الاتصال...' : 'مش متصل بواتساب';
    els.pairCard.classList.remove('hidden');

    if (data.qrCodeDataUrl) {
      els.qrImage.src = data.qrCodeDataUrl;
      els.qrImage.classList.remove('hidden');
      els.qrLoadingWave.classList.add('hidden');
    } else {
      els.qrImage.classList.add('hidden');
      els.qrLoadingWave.classList.remove('hidden');
    }

    if (data.pairingCode) {
      els.pairCodeValue.textContent = data.pairingCode;
      els.pairCodePanel.classList.remove('hidden');
    } else {
      els.pairCodePanel.classList.add('hidden');
    }
  }
}

async function pollStatus() {
  if (!state.authenticated) return;
  try {
    const res = await fetch('/api/status', { cache: 'no-store' });
    if (res.status === 401) {
      showPinLock();
      return;
    }
    if (!res.ok) return;
    renderConnectionStatus(await res.json());
  } catch {
    state.waStatus = 'offline';
    els.statusBadge.classList.remove('is-ready');
    els.statusBadge.classList.add('is-error');
    els.statusWave.classList.add('hidden');
    els.statusConnectedDot.classList.add('hidden');
    els.statusText.textContent = 'الخادم غير متصل';
  }
}

els.pairForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  clearPairError();

  const phoneNumber = els.pairPhoneInput.value.trim();
  const countryCode = els.pairCountrySelect.value;
  if (!phoneNumber) return;

  els.pairBtn.disabled = true;
  els.pairIdleText.classList.add('hidden');
  els.pairWave.classList.remove('hidden');

  try {
    const res = await fetch('/api/pair', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ phoneNumber, countryCode })
    });
    if (res.status === 401) {
      showPinLock();
      return;
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data.ok === false) {
      throw new Error(data.error || 'تعذر طلب كود الاقتران.');
    }
    els.pairCodeValue.textContent = data.pairingCode;
    els.pairCodePanel.classList.remove('hidden');
    await pollStatus();
  } catch (err) {
    if (err instanceof TypeError) {
      showPairError('الخادم مش شغال. شغّل start.bat أو npm start');
    } else {
      showPairError(err.message || 'تعذر طلب كود الاقتران.');
    }
  } finally {
    els.pairBtn.disabled = false;
    els.pairIdleText.classList.remove('hidden');
    els.pairWave.classList.add('hidden');
  }
});

els.reconnectBtn.addEventListener('click', async () => {
  els.reconnectBtn.disabled = true;
  try {
    const res = await fetch('/api/reconnect', { method: 'POST' });
    if (res.status === 401) {
      showPinLock();
      return;
    }
    await pollStatus();
  } finally {
    els.reconnectBtn.disabled = false;
  }
});

els.logoutBtn.addEventListener('click', async () => {
  els.logoutBtn.disabled = true;
  try {
    const res = await fetch('/api/logout', { method: 'POST' });
    if (res.status === 401) {
      showPinLock();
      return;
    }
    await pollStatus();
  } finally {
    els.logoutBtn.disabled = false;
  }
});

// PIN login handler
els.pinForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const pin = els.pinInput.value.trim();
  if (!pin) return;

  els.pinSubmitBtn.disabled = true;
  els.pinErrorBanner.classList.add('hidden');

  try {
    const res = await fetch('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pin })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok) {
      throw new Error(data.error || 'رمز الدخول غير صحيح.');
    }
    hidePinLock();
    await Promise.all([pollStatus(), loadContacts()]);
  } catch (err) {
    showPinLock(err.message || 'رمز الدخول غير صحيح.');
  } finally {
    els.pinSubmitBtn.disabled = false;
  }
});

// Single <video> synchronized preview
function updatePlayPauseIcons() {
  const paused = els.previewVideo.paused;
  els.playIcon.classList.toggle('hidden', !paused);
  els.pauseIcon.classList.toggle('hidden', paused);
}

async function playFromTrimStart() {
  const video = els.previewVideo;
  if (!state.selectedFile || !Number.isFinite(state.videoDuration) || state.videoDuration <= 0) {
    return;
  }

  video.muted = !state.soundEnabled;
  video.currentTime = state.trimStart;

  try {
    await video.play();
    els.autoplayPrompt.classList.add('hidden');
    updatePlayPauseIcons();
  } catch (err) {
    if (err && err.name === 'AbortError') return;
    video.pause();
    video.currentTime = state.trimStart;
    els.autoplayPrompt.classList.remove('hidden');
    updatePlayPauseIcons();
  }
}

function syncPlaybackLoop() {
  const video = els.previewVideo;
  if (state.selectedFile && state.videoDuration > 0 && els.resultWrap.classList.contains('hidden')) {
    if (!video.paused && video.currentTime >= state.trimEnd - 0.03) {
      video.currentTime = state.trimStart;
    }

    const clamped = Math.min(Math.max(video.currentTime, state.trimStart), state.trimEnd);
    const pct = (clamped / state.videoDuration) * 100;
    els.trimPlayhead.style.left = `${pct}%`;
    els.currentTimeLabel.textContent = formatTimecode(clamped);
  }
  state.rafId = window.requestAnimationFrame(syncPlaybackLoop);
}

function updateTrimUI() {
  const dur = state.videoDuration;
  if (dur <= 0) return;

  const startPct = (state.trimStart / dur) * 100;
  const endPct = (state.trimEnd / dur) * 100;
  const clipDur = Math.max(0, state.trimEnd - state.trimStart);

  els.startHandle.style.left = `${startPct}%`;
  els.endHandle.style.left = `${endPct}%`;
  els.trimSelection.style.left = `${startPct}%`;
  els.trimSelection.style.width = `${Math.max(0, endPct - startPct)}%`;

  els.startHandle.setAttribute('aria-valuemax', dur.toFixed(1));
  els.startHandle.setAttribute('aria-valuenow', state.trimStart.toFixed(1));
  els.endHandle.setAttribute('aria-valuemax', dur.toFixed(1));
  els.endHandle.setAttribute('aria-valuenow', state.trimEnd.toFixed(1));

  els.trimStartReadout.textContent = formatTimecode(state.trimStart);
  els.trimEndReadout.textContent = formatTimecode(state.trimEnd);
  els.trimDurationReadout.textContent = `${clipDur.toFixed(1)}s`;
  els.clipRangeLabel.textContent = formatTimecode(state.trimEnd);
  els.stageMeta.textContent = `512×512 • ${clipDur.toFixed(1)}s`;
}

function setTrimFromPointer(clientX, which) {
  const rect = els.trimTrack.getBoundingClientRect();
  if (rect.width <= 0 || state.videoDuration <= 0) return;

  const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
  const targetSec = Number((ratio * state.videoDuration).toFixed(2));
  const minSpan = Math.min(MIN_DURATION_SEC, state.videoDuration);

  if (which === 'start') {
    let nextStart = Math.min(targetSec, state.videoDuration - minSpan);
    nextStart = Math.max(0, nextStart);
    let nextEnd = state.trimEnd;

    if (nextEnd - nextStart < minSpan) {
      nextEnd = Math.min(state.videoDuration, nextStart + minSpan);
    }
    if (nextEnd - nextStart > MAX_DURATION_SEC) {
      nextEnd = nextStart + MAX_DURATION_SEC;
    }

    state.trimStart = Number(nextStart.toFixed(2));
    state.trimEnd = Number(nextEnd.toFixed(2));
  } else {
    let nextEnd = Math.max(targetSec, minSpan);
    nextEnd = Math.min(state.videoDuration, nextEnd);
    let nextStart = state.trimStart;

    if (nextEnd - nextStart < minSpan) {
      nextStart = Math.max(0, nextEnd - minSpan);
    }
    if (nextEnd - nextStart > MAX_DURATION_SEC) {
      nextStart = nextEnd - MAX_DURATION_SEC;
    }

    state.trimStart = Number(nextStart.toFixed(2));
    state.trimEnd = Number(nextEnd.toFixed(2));
  }

  updateTrimUI();
  els.previewVideo.muted = !state.soundEnabled;
  els.previewVideo.currentTime = state.trimStart;
  if (els.previewVideo.paused) {
    playFromTrimStart();
  }
}

function bindHandle(handleEl, which) {
  handleEl.addEventListener('pointerdown', (e) => {
    if (!state.selectedFile || state.videoDuration <= 0) return;
    e.preventDefault();
    state.activeHandle = which;
    handleEl.classList.add('is-active');
    handleEl.setPointerCapture(e.pointerId);
    setTrimFromPointer(e.clientX, which);
  });

  handleEl.addEventListener('pointermove', (e) => {
    if (state.activeHandle !== which) return;
    e.preventDefault();
    setTrimFromPointer(e.clientX, which);
  });

  const endDrag = (e) => {
    if (state.activeHandle !== which) return;
    state.activeHandle = null;
    handleEl.classList.remove('is-active');
    if (handleEl.hasPointerCapture(e.pointerId)) {
      handleEl.releasePointerCapture(e.pointerId);
    }
    playFromTrimStart();
  };

  handleEl.addEventListener('pointerup', endDrag);
  handleEl.addEventListener('pointercancel', endDrag);
}

bindHandle(els.startHandle, 'start');
bindHandle(els.endHandle, 'end');

function showLivePreviewStage() {
  els.resultWrap.classList.add('hidden');
  els.livePreviewWrap.classList.remove('hidden');
  els.stageTitleText.textContent = 'معاينة الملصق';
  if (state.selectedFile) {
    playFromTrimStart();
  }
}

function handleVideoSelection(file) {
  clearError();
  if (!file) return;

  const lower = (file.name || '').toLowerCase();
  const validExt = lower.endsWith('.mp4') || lower.endsWith('.mov') || lower.endsWith('.webm');
  const validMime = file.type.startsWith('video/');
  if (!validExt && !validMime) {
    showError('صيغة الفيديو غير مدعومة. اختار MP4 أو MOV أو WebM.');
    return;
  }

  if (file.size > MAX_FILE_BYTES) {
    showError('حجم الفيديو يتجاوز 30 ميجابايت.');
    return;
  }

  if (state.videoObjectUrl) {
    URL.revokeObjectURL(state.videoObjectUrl);
  }

  state.selectedFile = file;
  state.videoObjectUrl = URL.createObjectURL(file);

  els.fileName.textContent = file.name;
  els.fileSize.textContent = formatBytes(file.size);
  els.filePill.classList.remove('hidden');
  els.changeVideoBtn.classList.remove('hidden');

  els.emptyStage.classList.add('hidden');
  els.resultWrap.classList.add('hidden');
  els.livePreviewWrap.classList.remove('hidden');
  els.previewVideo.classList.remove('hidden');
  els.playbackBar.classList.remove('hidden');
  els.autoplayPrompt.classList.add('hidden');
  els.stageTitleText.textContent = 'معاينة الملصق';

  const video = els.previewVideo;
  video.pause();
  video.muted = !state.soundEnabled;
  video.src = state.videoObjectUrl;
  video.load();
}

els.previewVideo.addEventListener('loadedmetadata', () => {
  const duration = els.previewVideo.duration;
  if (!Number.isFinite(duration) || duration <= 0) {
    showError('تعذر قراءة مدة الفيديو. جرّب ملف آخر.');
    return;
  }

  state.videoDuration = duration;
  state.trimStart = 0;
  state.trimEnd = Number(Math.min(duration, MAX_DURATION_SEC).toFixed(2));

  els.trimBlock.classList.remove('is-disabled');
  updateTrimUI();
  updateSendButtonState();
  playFromTrimStart();
});

els.previewVideo.addEventListener('click', () => {
  if (!state.selectedFile) return;
  if (els.previewVideo.paused) {
    playFromTrimStart();
  } else {
    els.previewVideo.pause();
    updatePlayPauseIcons();
  }
});

els.previewVideo.addEventListener('play', updatePlayPauseIcons);
els.previewVideo.addEventListener('pause', updatePlayPauseIcons);

els.playPauseBtn.addEventListener('click', () => {
  if (!state.selectedFile) return;
  if (els.previewVideo.paused) {
    playFromTrimStart();
  } else {
    els.previewVideo.pause();
    updatePlayPauseIcons();
  }
});

els.unblockAudioBtn.addEventListener('click', () => {
  els.autoplayPrompt.classList.add('hidden');
  playFromTrimStart();
});

els.dropzone.addEventListener('click', () => els.videoInput.click());
els.changeVideoBtn.addEventListener('click', () => els.videoInput.click());

els.dropzone.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault();
    els.videoInput.click();
  }
});

els.videoInput.addEventListener('change', (e) => {
  const file = e.target.files?.[0];
  if (file) handleVideoSelection(file);
  els.videoInput.value = '';
});

els.dropzone.addEventListener('dragover', (e) => {
  e.preventDefault();
  els.dropzone.classList.add('is-dragover');
});

els.dropzone.addEventListener('dragleave', (e) => {
  if (!els.dropzone.contains(e.relatedTarget)) {
    els.dropzone.classList.remove('is-dragover');
  }
});

els.dropzone.addEventListener('drop', (e) => {
  e.preventDefault();
  els.dropzone.classList.remove('is-dragover');
  const file = e.dataTransfer?.files?.[0];
  if (file) handleVideoSelection(file);
});

els.soundToggle.addEventListener('click', () => {
  state.soundEnabled = !state.soundEnabled;
  els.soundToggle.setAttribute('aria-pressed', String(state.soundEnabled));
  els.soundOnIcon.classList.toggle('hidden', !state.soundEnabled);
  els.soundOffIcon.classList.toggle('hidden', state.soundEnabled);
  const titleEl = els.soundToggle.querySelector('.sound-toggle-title');
  if (titleEl) {
    titleEl.textContent = state.soundEnabled ? 'الصوت مفعّل' : 'بدون صوت';
  }
  els.soundToggleSub.textContent = state.soundEnabled
    ? 'إرسال ملصق واتساب متحرك بالصوت'
    : 'إرسال ملصق متحرك بدون صوت';

  if (state.selectedFile) {
    els.previewVideo.muted = !state.soundEnabled;
  }
});

function resolveRecipientSelection() {
  const val = els.recipientSelect.value;
  if (val === 'self') {
    return { toSelf: true, phoneNumber: '', countryCode: '', label: 'رسائل لنفسي', shouldSave: false };
  }
  if (val.startsWith('contact:')) {
    const id = val.slice('contact:'.length);
    const contact = state.contacts.find((c) => c.id === id);
    if (!contact) {
      throw new Error('جهة الاتصال المختارة غير موجودة.');
    }
    return {
      toSelf: false,
      phoneNumber: contact.phone,
      countryCode: contact.countryCode,
      label: contact.name,
      shouldSave: false
    };
  }

  const phoneNumber = els.recipientPhoneInput.value.trim();
  const countryCode = els.recipientCountrySelect.value;
  if (!phoneNumber) {
    throw new Error('يرجى إدخال رقم الواتساب المستلم.');
  }
  const shouldSave = els.saveContactCheck.checked;
  const saveName = els.contactNameInput.value.trim();
  if (shouldSave && !saveName) {
    throw new Error('يرجى إدخال اسم لحفظ جهة الاتصال.');
  }
  return {
    toSelf: false,
    phoneNumber,
    countryCode,
    label: saveName || `+${countryCode}${phoneNumber.replace(/^0+/, '')}`,
    shouldSave,
    saveName
  };
}

async function sendSticker({ videoFile, startTime, duration, includeAudio, toSelf, phoneNumber, countryCode }) {
  const fd = new FormData();
  fd.append('video', videoFile);
  fd.append('startTime', String(startTime));
  fd.append('duration', String(duration));
  fd.append('includeAudio', String(includeAudio));
  fd.append('toSelf', String(toSelf));
  if (!toSelf) {
    fd.append('phoneNumber', phoneNumber);
    fd.append('countryCode', countryCode);
  }

  let res;
  try {
    res = await fetch('/api/send-sticker', {
      method: 'POST',
      body: fd
    });
  } catch {
    throw new Error('NETWORK_ERROR');
  }

  if (res.status === 401) throw new Error('PIN_REQUIRED');
  const data = await res.json().catch(() => ({}));
  if (res.status === 409) throw new Error('NOT_CONNECTED');
  if (!res.ok || data.ok === false) throw new Error(data.error || 'فشل الإرسال');

  return data;
}

els.sendBtn.addEventListener('click', async () => {
  clearError();
  if (!state.selectedFile || state.isSending) return;

  let recipient;
  try {
    recipient = resolveRecipientSelection();
  } catch (err) {
    showError(err.message);
    return;
  }

  els.previewVideo.pause();
  updatePlayPauseIcons();
  setSendingUI(true);

  const startTime = Number(state.trimStart.toFixed(3));
  const duration = Number(Math.max(MIN_DURATION_SEC, state.trimEnd - state.trimStart).toFixed(3));

  try {
    const data = await sendSticker({
      videoFile: state.selectedFile,
      startTime,
      duration,
      includeAudio: state.soundEnabled,
      toSelf: recipient.toSelf,
      phoneNumber: recipient.phoneNumber,
      countryCode: recipient.countryCode
    });

    if (recipient.shouldSave) {
      const saveRes = await fetch('/api/contacts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: recipient.saveName,
          countryCode: recipient.countryCode,
          phone: recipient.phoneNumber
        })
      });
      if (saveRes.ok) {
        const saved = await saveRes.json();
        if (saved.contact) {
          state.contacts = [
            ...state.contacts.filter((c) => c.id !== saved.contact.id),
            saved.contact
          ];
          const newVal = `contact:${saved.contact.id}`;
          localStorage.setItem(LAST_RECIPIENT_KEY, newVal);
          renderRecipientsDropdown(newVal);
          els.saveContactCheck.checked = false;
          els.contactNameInput.value = '';
          els.contactNameInput.classList.add('hidden');
        }
      }
    }

    els.livePreviewWrap.classList.add('hidden');
    els.resultWrap.classList.remove('hidden');
    els.stageTitleText.textContent = 'الملصق اتبعت';
    els.resultRecipientLabel.textContent = recipient.label;
    els.successBannerText.textContent = `الملصق اتبعت على واتساب إلى «${recipient.label}»`;

    const bubble = els.resultWrap.querySelector('.wa-sticker-bubble');
    if (bubble) {
      bubble.style.animation = 'none';
      void bubble.offsetWidth;
      bubble.style.animation = '';
    }

    if (data.previewDataUrl) {
      els.resultStickerImg.src = data.previewDataUrl;
    }
    els.resultSoundBadge.classList.toggle('hidden', !data.isSoundSticker);
    els.resultWrap.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  } catch (err) {
    if (err.message === 'PIN_REQUIRED') {
      showPinLock();
    } else if (err.message === 'NOT_CONNECTED') {
      showError('مش متصل بواتساب');
      els.pairCard.classList.remove('hidden');
      els.pairCard.scrollIntoView({ behavior: 'smooth', block: 'start' });
    } else if (err.message === 'NETWORK_ERROR') {
      showError('الخادم مش شغال. شغّل start.bat أو npm start');
    } else {
      showError(err.message || 'فشل الإرسال');
    }
  } finally {
    setSendingUI(false);
  }
});

els.backToEditBtn.addEventListener('click', showLivePreviewStage);
els.sendAnotherBtn.addEventListener('click', showLivePreviewStage);

async function boot() {
  try {
    const authRes = await fetch('/api/auth/status', { cache: 'no-store' });
    if (authRes.ok) {
      const auth = await authRes.json();
      if (auth.pinRequired && !auth.authenticated) {
        showPinLock();
      } else {
        hidePinLock();
        await Promise.all([pollStatus(), loadContacts()]);
      }
    }
  } catch {
    await pollStatus();
  }

  state.statusTimer = setInterval(pollStatus, 5000);
  state.rafId = window.requestAnimationFrame(syncPlaybackLoop);
}

boot();
