'use strict';
const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
const { LANGUAGES, suggestStateFromCoords, t, speechLang } = window.DhaariI18n;

let state = {
  profile: null,
  opportunities: [],
  ledger: [],
  claims: [],
  applications: [],
  students: [],
  careers: [],
  orgs: [],
  summary: {},
  facilitator: null,
  chain: {},
  user: null,
  billing: null,
  revenue: null
};

let currentFilter = 'all';
let obStep = 1;
let selectedRoadmapCode = null;
let discoveredCandidates = [];
let activeRecognition = null;

let authMode = 'login'; // login | register | recover
let authChannel = 'mobile'; // mobile | email
let otpMode = false;
let pendingVerification = false;
let adminLoginMode = false;
let backendUnavailable = false;

const backendUnavailableMessage = 'DHAARI API is not connected to this site. Sign-in and account actions require the backend server; demo codes appear only after the API responds. No SMS or email is sent.';

let lang = (() => { try { return localStorage.getItem('dhaari.lang') || 'English'; } catch { return 'English'; } })();
let authToken = (() => { try { if(location.hash==='#admin-login')return ''; return sessionStorage.getItem('dhaari.admin-token') || localStorage.getItem('dhaari.token') || ''; } catch { return ''; } })();
let studentId = (() => { try { return localStorage.getItem('dhaari.student') || ''; } catch { return ''; } })();

const APP_STATUSES = [
  'Saved',
  'Preparing Documents',
  'Ready to Apply',
  'Applied',
  'Under Review',
  'Approved',
  'Rejected',
  'Benefit Received'
];

const GUIDED_PROMPTS = [
  'I fix phones or household electronics',
  'I help keep shop accounts and bills',
  'I stitch clothes or draw patterns',
  'I help with farming or fish ponds',
  'I teach younger children at home',
  'I help neighbours with online forms'
];

const money = n => '₹' + Number(n || 0).toLocaleString('en-IN');
const dateFmt = d => new Date(d).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
const esc = x => String(x ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const shortHash = h => (h ? `${h.slice(0, 10)}…${h.slice(-6)}` : '');
const orgName = id => (state.orgs.find(o => o.id === id) || {}).name || id;

const API_ORIGIN = (typeof window !== 'undefined' && window.DHAARI_API_ORIGIN ? String(window.DHAARI_API_ORIGIN).replace(/\/+$/, '') : '');
const apiUrl = url => (API_ORIGIN && typeof url === 'string' && url.startsWith('/api/') ? `${API_ORIGIN}${url}` : url);

async function api(url, opts = {}) {
  const headers = { 'Content-Type': 'application/json', ...(opts.headers || {}) };
  if (authToken) headers.Authorization = `Bearer ${authToken}`;
  let res;
  try {
    res = await fetch(apiUrl(url), { ...opts, headers });
  } catch {
    throw new Error('Cannot reach the DHAARI API. Check that the backend server is running and the API origin / proxy is configured.');
  }
  const responseText = await res.text();
  let data = {};
  if (responseText.trim()) {
    try {
      data = JSON.parse(responseText);
    } catch {
      if (res.status === 404 || /text\/html/i.test(res.headers.get('content-type') || '') || /<!doctype html|<html\b/i.test(responseText)) {
        backendUnavailable = true;
        $('#authDemoText').textContent = backendUnavailableMessage;
        throw new Error(backendUnavailableMessage);
      }
      throw new Error(`DHAARI API returned a non-JSON response (HTTP ${res.status}). Check the backend and Netlify /api proxy.`);
    }
  } else if (!res.ok) {
    if (res.status === 404) {
      backendUnavailable = true;
      $('#authDemoText').textContent = backendUnavailableMessage;
      throw new Error(backendUnavailableMessage);
    }
    throw new Error(`DHAARI API returned an empty response (HTTP ${res.status}). Check the backend logs.`);
  }
  if (!res.ok) throw Object.assign(new Error(data.error || 'Something went wrong'), { details: data.details || [], status: res.status, data });
  return data;
}

function errorText(e) {
  return e.details && e.details.length ? `${e.message}: ${e.details.map(d => d.issue).join('; ')}` : e.message;
}

function toast(msg) {
  const el = $('#toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(window.toastTimer);
  window.toastTimer = setTimeout(() => el.classList.remove('show'), 4500);
}

// === LANGUAGE & I18N ===
function applyLanguage(newLang) {
  lang = LANGUAGES.some(l => l.code === newLang) ? newLang : 'English';
  try { localStorage.setItem('dhaari.lang', lang); } catch { /* ignore */ }
  document.documentElement.lang = speechLang(lang).split('-')[0];
  document.documentElement.dir = lang === 'Urdu' ? 'rtl' : 'ltr';

  // Auth gate strings
  $('#authBrandTag').textContent = t(lang, 'brandTag');
  $('#sideBrandTag').textContent = t(lang, 'brandTag');
  $('#authWelcomeTitle').textContent = t(lang, 'welcomeTitle');
  $('#authWelcomeSub').textContent = t(lang, 'welcomeSub');
  $('#detectLocationLabel').textContent = t(lang, 'detectLocation');
  $('#geoStatus').textContent = t(lang, 'locationHint');
  $('#chooseLangLabel').textContent = t(lang, 'chooseLang').toUpperCase();
  $('#tabLogin').textContent = t(lang, 'loginTab');
  $('#tabRegister').textContent = t(lang, 'registerTab');
  $('#tabRecover').textContent = t(lang, 'recoverTab');
  $('#chanMobile').textContent = t(lang, 'mobileOpt');
  $('#chanEmail').textContent = t(lang, 'emailOpt');
  $('#authDemoText').textContent = backendUnavailable ? backendUnavailableMessage : t(lang, 'demoBanner');
  $('#demoQuickLabel').textContent = t(lang, 'demoQuickLogin');
  $('#tabRegister').textContent=t(lang,'createAccount');
  $('#getStartedBtn').textContent=`${t(lang,'continueBtn')} →`;
  $('#changeLanguageBtn').textContent=`← ${t(lang,'changeLanguage')}`;
  $('#authIdentifierLabel').firstChild.textContent=authChannel==='mobile'?`${t(lang,'mobileOpt')} (10 digits)`:t(lang,'emailOpt');
  $('#togglePasswordBtn').textContent=t(lang,'showPassword');
  const roleLabel=$('#authRoleWrap label');if(roleLabel){const n=[...roleLabel.childNodes].find(x=>x.nodeType===Node.TEXT_NODE&&x.textContent.trim());if(n)n.textContent=t(lang,'accountType');}

  // App strings
  $$('[data-i18n]').forEach(el => { el.textContent = t(lang, el.dataset.i18n); });
  $('#heroLine1').textContent = t(lang, 'heroLine1');
  $('#heroLine2').textContent = t(lang, 'heroLine2');
  $('#heroSub').textContent = t(lang, 'heroSub');
  $('#talkToDhaariBtn').textContent = t(lang, 'talkToDhaari');
  $('#talkSubBtn').textContent = t(lang, 'talkSub');
  $('#getStartedBtn').textContent = `${t(lang, 'continueBtn')} →`;
  $('#obTitle').textContent = t(lang, 'onboardingTitle');
  $('#obSub').textContent = t(lang, 'onboardingSub');
  $('#obSaveLaterBtn').textContent = t(lang, 'saveContinueLater');
  $('#skillIntroText').textContent = t(lang, 'skillIntro');
  $('#micBtnLabel').textContent = t(lang, 'micStart');
  $('#analyzeSkillsBtn').textContent = `${t(lang, 'analyzeSkills')} →`;
  $('#confirmSkillsBtn').textContent = `${t(lang, 'confirmSkillsBtn')} →`;
  if($('#workspaceNavLabel'))$('#workspaceNavLabel').textContent=t(lang,'navWorkspace');
  if(state.user&&state.profile&&!$('#profileForm').hidden){
    const keys={name:'fieldName',age:'fieldAge',gender:'fieldGender',state:'fieldState',district:'fieldDistrict',village:'fieldVillage',school:'fieldSchool',classLevel:'fieldClass',annualIncome:'fieldIncome',category:'fieldCategory',marks:'fieldMarks',skills:'fieldSkills',interests:'fieldInterests'};
    for(const [name,key] of Object.entries(keys)){const label=$(`#profileForm [name="${name}"]`)?.closest('label');if(label){const textNode=[...label.childNodes].find(n=>n.nodeType===Node.TEXT_NODE&&n.textContent.trim());if(textNode)textNode.textContent=t(lang,key);}}
  }

  // Sync selectors
  if ($('#languageSelect')) $('#languageSelect').value = lang;
  if ($('#obLanguage')) $('#obLanguage').value = lang;
  renderLangGrid();
  if (state.user && authToken) {
    api('/api/preferences', { method:'POST', body:JSON.stringify({language:lang}) }).catch(() => toast('Language saved on this device; profile sync is unavailable right now.'));
  }
}

function renderLangGrid() {
  $('#langGrid').innerHTML = LANGUAGES.map(l =>
    `<button type="button" class="lang-pill ${l.code === lang ? 'active' : ''}" data-lang="${esc(l.code)}">${esc(l.native.split(' · ')[0])}<br><small>${esc(l.code)}</small></button>`
  ).join('');
}

function populateLanguageSelects() {
  const opts = LANGUAGES.map(l => `<option value="${esc(l.code)}">${esc(l.native)}</option>`).join('');
  $('#languageSelect').innerHTML = opts;
  $('#obLanguage').innerHTML = opts;
}

function detectLocationLanguage() {
  if (!navigator.geolocation) {
    $('#geoStatus').textContent = 'Geolocation is not supported in this browser. Please choose your language below.';
    return;
  }
  $('#geoStatus').textContent = 'Requesting location permission…';
  navigator.geolocation.getCurrentPosition(
    pos => {
      const match = suggestStateFromCoords(pos.coords.latitude, pos.coords.longitude);
      if (match) {
        $('#geoStatus').textContent = `Detected approximate region: ${match.state}. Suggested language: ${match.language} (you can change it anytime).`;
        applyLanguage(match.language);
      } else {
        $('#geoStatus').textContent = 'Location detected. Please select your preferred language below.';
      }
    },
    () => {
      $('#geoStatus').textContent = 'Location permission declined. Please select your preferred language manually.';
    },
    { timeout: 6000 }
  );
}

// === AUTHENTICATION FLOW ===
function updateAuthFormUI() {
  $('#adminLoginNotice').hidden=!adminLoginMode;
  $('#adminLoginBtn').hidden=adminLoginMode;
  $('#adminLoginBackBtn').hidden=!adminLoginMode;
  $$('.auth-tab').forEach(b=>b.hidden=adminLoginMode);
  $('#changeLanguageBtn').hidden=adminLoginMode;
  $('.channel-toggle').hidden=adminLoginMode;
  $('#authDemoBanner').hidden=adminLoginMode;
  $('.demo-quick-row').hidden=adminLoginMode;
  $$('.auth-tab').forEach(b => b.classList.toggle('active', b.dataset.authTab === authMode));
  $$('.channel-btn').forEach(b => b.classList.toggle('active', b.dataset.channel === authChannel));
  $('#authNameWrap').hidden = authMode !== 'register' || pendingVerification;
  $('#authRoleWrap').hidden = authMode !== 'register' || pendingVerification;
  const orgAccount=['faculty','ngo','employer','school'].includes($('#authRole').value);
  $('#authOrgWrap').hidden = authMode !== 'register' || pendingVerification || !orgAccount;
  $('#authOrgName').required = authMode === 'register' && orgAccount && !pendingVerification;
  $('#authIdentifierLabel').firstChild.textContent = adminLoginMode?'Administrator email':authChannel === 'mobile' ? 'Mobile number (10 digits)' : 'Email address';
  $('#authIdentifier').placeholder = authChannel === 'mobile' ? 'e.g. 9876543210' : 'e.g. student@example.com';

  const showOtpInput = pendingVerification || (authMode === 'login' && otpMode) || (authMode === 'recover' && pendingVerification);
  $('#authOtpWrap').hidden = !showOtpInput;
  $('#authPasswordWrap').hidden = (authMode === 'login' && otpMode) || (authMode === 'register' && pendingVerification);
  if (authMode === 'recover' && pendingVerification) {
    $('#authPasswordWrap').hidden = false;
    $('#authPasswordWrap').querySelector('input').placeholder = 'Enter new password (min 4 chars)';
  } else {
    $('#authPasswordWrap').querySelector('input').placeholder = 'Minimum 4 characters';
  }

  $('#authOtpLoginBtn').hidden = adminLoginMode||authMode !== 'login';
  $('#authOtpLoginBtn').textContent = otpMode ? 'Sign in with password instead' : 'Sign in with OTP instead';

  $('#authSubmitBtn').textContent = adminLoginMode?'Sign in to administrator workspace →':pendingVerification
    ? (authMode === 'recover' ? 'Reset password →' : 'Verify & continue →')
    : authMode === 'register'
      ? 'Register & get verification code →'
      : authMode === 'recover'
        ? 'Send recovery code →'
        : otpMode ? 'Send / Verify OTP →' : 'Sign in →';
  $('#authErrorBox').hidden = true;
}

async function handleAuthSubmit(e) {
  e.preventDefault();
  $('#authErrorBox').hidden = true;
  const identifier = $('#authIdentifier').value.trim();
  const password = $('#authPassword').value;
  const name = $('#authName').value.trim();
  const code = $('#authOtpCode').value.trim();

  try {
    if(adminLoginMode){const r=await api('/api/auth/admin/login',{method:'POST',body:JSON.stringify({identifier,password})});await completeSignIn(r.token,r.user);return;}
    if (authMode === 'register') {
      if (!pendingVerification) {
        const role=$('#authRole').value;
        const r = await api('/api/auth/register', {
          method: 'POST',
          body: JSON.stringify({ mode: authChannel, identifier, name, password, language: lang, role, orgName:$('#authOrgName').value.trim() })
        });
        pendingVerification = true;
        if (r.demoCode) {
          $('#demoCodeDisplay').hidden = false;
          $('#demoCodeDisplay').textContent = `DEMO CODE: ${r.demoCode}`;
        }
        updateAuthFormUI();
        toast(r.message);
      } else {
        const r = await api('/api/auth/verify', { method: 'POST', body: JSON.stringify({ identifier, code }) });
        completeSignIn(r.token, r.user);
      }
      return;
    }

    if (authMode === 'recover') {
      if (!pendingVerification) {
        const r = await api('/api/auth/recover', { method: 'POST', body: JSON.stringify({ identifier }) });
        pendingVerification = true;
        if (r.demoCode) {
          $('#demoCodeDisplay').hidden = false;
          $('#demoCodeDisplay').textContent = `DEMO RECOVERY CODE: ${r.demoCode}`;
        }
        updateAuthFormUI();
        toast(r.demoCode ? 'Demo recovery code generated; no email or SMS was sent.' : 'Recovery code sent by the configured provider.');
      } else {
        const r = await api('/api/auth/recover', { method: 'POST', body: JSON.stringify({ identifier, code, newPassword: password }) });
        pendingVerification = false;
        authMode = 'login';
        $('#demoCodeDisplay').hidden = true;
        updateAuthFormUI();
        toast(r.message);
      }
      return;
    }

    // Login mode
    if (otpMode) {
      if (!pendingVerification) {
        const r = await api('/api/auth/login', { method: 'POST', body: JSON.stringify({ identifier, requestOtp: true }) });
        pendingVerification = true;
        if (r.demoCode) {
          $('#demoCodeDisplay').hidden = false;
          $('#demoCodeDisplay').textContent = `DEMO OTP: ${r.demoCode}`;
        }
        updateAuthFormUI();
      } else {
        const r = await api('/api/auth/login', { method: 'POST', body: JSON.stringify({ identifier, otp: code }) });
        completeSignIn(r.token, r.user);
      }
      return;
    }

    const r = await api('/api/auth/login', { method: 'POST', body: JSON.stringify({ identifier, password }) });
    completeSignIn(r.token, r.user);
  } catch (err) {
    if (err.data && err.data.requiresVerification) {
      authMode = 'register';
      pendingVerification = true;
      if (err.data.demoCode) {
        $('#demoCodeDisplay').hidden = false;
        $('#demoCodeDisplay').textContent = `DEMO CODE: ${err.data.demoCode}`;
      }
      updateAuthFormUI();
    }
    $('#authErrorBox').hidden = false;
    $('#authErrorBox').textContent = errorText(err);
  }
}

async function completeSignIn(token, user) {
  authToken = token;
  studentId = user.studentId || '';
  if(user.language) applyLanguage(user.language);
  try {
    if(user.role==='admin'){localStorage.removeItem('dhaari.token');sessionStorage.setItem('dhaari.admin-token',authToken);}
    else{sessionStorage.removeItem('dhaari.admin-token');localStorage.setItem('dhaari.token', authToken);}
    localStorage.setItem('dhaari.student', studentId);
  } catch { /* ignore */ }
  pendingVerification = false;
  $('#demoCodeDisplay').hidden = true;
  $('#authGate').hidden = true;
  $('#appShell').hidden = false;
  await refresh();
  const roleViews={student:['home','discover','careers','opportunities','tracker','ledger','profile','onboarding','mentorship','learning','verification'],faculty:['facilitator','workspace','mentorship','profile','verification'],ngo:['workspace','billing','profile','verification'],employer:['workspace','billing','profile','verification'],school:['workspace','billing','facilitator','verification'],admin:['admin','revenue','facilitator','workspace','billing','profile']};
  const requestedView=location.hash.slice(1);
  if((roleViews[user.role]||[]).includes(requestedView)){showView(requestedView,'replace');return;}
  if (user.role === 'faculty') {
    showView('facilitator');
  } else if(['employer','ngo','school'].includes(user.role)) {
    if(user.orgAdmin&&state.user.orgId&&state.billing)showView('billing');else showView('workspace');
  } else if(user.role==='admin') {
    showView('admin');
  } else if (state.profile && state.profile.onboardingComplete === false) {
    obStep = state.profile.onboardingStep || 1;
    showView('onboarding');
  } else if(user.role==='student') {
    showView('home');
  } else {
    showView('home');
  }
}

async function quickDemoSignIn(identifier, password) {
  try {
    const r = await api('/api/auth/login', { method: 'POST', body: JSON.stringify({ identifier, password }) });
    await completeSignIn(r.token, r.user);
    toast(`Signed in as ${r.user.name} (Demo)`);
  } catch (err) {
    toast(errorText(err));
  }
}

async function logout() {
  try { await api('/api/auth/logout', { method: 'POST' }); } catch { /* ignore */ }
  authToken = '';
  studentId = '';
  try { localStorage.removeItem('dhaari.token'); localStorage.removeItem('dhaari.student'); } catch { /* ignore */ }
  try { sessionStorage.removeItem('dhaari.admin-token'); } catch { /* ignore */ }
  $('#appShell').hidden = true;
  $('#authGate').hidden = false;
  $('#authExperience').hidden = true;
  $('#authLangStep').hidden = false;
  pendingVerification = false;
  otpMode = false;
  updateAuthFormUI();
}

// === VIEWS & NAVIGATION ===
function showView(name,historyMode='replace') {
  const allowed={student:['home','discover','skills','careers','opportunities','tracker','ledger','profile','onboarding','mentorship','learning','verification'],faculty:['facilitator','workspace','mentorship','profile','verification'],ngo:['workspace','billing','profile','verification'],employer:['workspace','billing','profile','verification'],school:['workspace','billing','facilitator','verification'],admin:['admin','revenue','facilitator','workspace','billing','profile']};
  if(state.user&&!(allowed[state.user.role]||[]).includes(name)){toast('This section is not available for your account.');return;}
  if(name==='profile'&&!state.profile){toast('Your account has no student profile.');return;}
  if(name==='billing'&&state.user?.role!=='admin'&&(!state.user?.orgAdmin||!['employer','ngo','school'].includes(state.user?.role)||!state.billing)){toast('Billing is available to verified organisation administrators.');return;}
  if(name==='revenue'&&!adminCan('finance')){toast('Revenue administration requires the finance permission.');return;}
  $$('.view').forEach(v => v.classList.toggle('active', v.id === `view-${name}`));
  $$('.nav-item').forEach(n => n.classList.toggle('active', n.dataset.view === name));
  const titles = {
    home: t(lang, 'navHome'),
    discover: t(lang, 'navDiscover'),
    skills: 'Skills library',
    careers: t(lang, 'navCareers'),
    opportunities: t(lang, 'navOpps'),
    tracker: t(lang, 'navTracker'),
    ledger: t(lang, 'navLedger'),
    facilitator: t(lang, 'navFacilitator'),
    profile: t(lang, 'navProfile'),
    billing: t(lang,'navBilling'),
    revenue: t(lang,'navRevenue'),
    mentorship: t(lang,'navMentorship'), workspace: t(lang,'navWorkspace'), admin: t(lang,'navAdmin'),
    learning: t(lang,'navLearning'),
    verification: 'Identity verification',
    onboarding: 'Onboarding'
  };
  $('#crumbTitle').textContent = titles[name] || t(lang,'navHome');
  $('#sidebar').classList.remove('open');
  window.scrollTo({ top: 0, behavior: 'smooth' });
  if (name === 'profile'&&state.profile) fillProfileForm();
  if (name === 'onboarding') fillOnboardingForm();
  if (name === 'discover') renderDiscoverView();
  if (name === 'skills') loadSkillsLibrary();
  if (name === 'facilitator') renderFacilitator();
  if (name === 'billing') renderBilling();
  if (name === 'revenue') renderRevenue();
  if(name==='mentorship')renderMentorships();
  if(name==='learning')renderLearningLibrary();
  if(name==='workspace')renderWorkspace();
  if(name==='admin')loadAdminWorkspace();
  if(name==='verification')renderVerificationView();
  if(historyMode==='push')history.pushState(null,'',`#${name}`);else if(historyMode==='replace')history.replaceState(null,'',`#${name}`);
}

function openAuthScreen(view='sign-in',historyMode='push'){
  $('#appShell').hidden=true;$('#authGate').hidden=false;
  $('#authGate').scrollTop=0;window.scrollTo(0,0);
  const language=view==='language';$('#authLangStep').hidden=!language;$('#authExperience').hidden=language;
  adminLoginMode=view==='admin-login';
  authMode=view==='sign-up'?'register':view==='recover'?'recover':'login';
  authChannel=adminLoginMode?'email':'mobile';pendingVerification=false;otpMode=false;
  $('#demoCodeDisplay').hidden=true;updateAuthFormUI();if(historyMode==='push')history.pushState(null,'',`#${view}`);else if(historyMode==='replace')history.replaceState(null,'',`#${view}`);
  if(!language)$('#authIdentifier').focus({preventScroll:true});
}

function opportunityIcon(o) {
  return o.type === 'Scholarship' ? '✿' : o.type === 'Apprenticeship' ? '⌘' : o.type === 'Competition' ? '✦' : '✳';
}

// === RENDERING ===
function render() {
  const p = state.profile;
  const u=state.user||{};
  if(state.facilitator&&state.students.length)renderStudents($('#studentSearch').value);
  $('#navBilling').hidden = !(u.role==='admin'||(u.orgAdmin&&['employer','ngo','school'].includes(u.role)&&!!state.billing));
  $('#navRevenue').hidden = !adminCan('finance');
  $('#navMentorship').hidden=!['student','faculty'].includes(state.user?.role);
  $('#navLearning').hidden=state.user?.role!=='student';
  $('#navVerification').hidden=!['student','faculty','ngo','employer','school'].includes(state.user?.role);
  $('#navWorkspace').hidden=!['faculty','ngo','employer','school'].includes(state.user?.role);
  $('#navAdmin').hidden=state.user?.role!=='admin';
  $('#navFacilitator').hidden=!['faculty','school','admin'].includes(u.role);
  $$('.nav-item').forEach(n=>{const role=state.user?.role;const visible=role==='student'?['home','discover','careers','opportunities','tracker','ledger','mentorship','learning','profile','verification'].includes(n.dataset.view):role==='faculty'?['facilitator','workspace','mentorship','verification'].includes(n.dataset.view):role==='school'?['workspace','billing','facilitator','verification'].includes(n.dataset.view):['ngo','employer'].includes(role)?['workspace','billing','verification'].includes(n.dataset.view):role==='admin'?['admin','revenue','facilitator','workspace','billing'].includes(n.dataset.view):false;n.hidden=!visible&&(['home','discover','careers','opportunities','tracker','ledger','mentorship','learning','facilitator','workspace','admin','billing','revenue','verification'].includes(n.dataset.view)||n.classList.contains('student-nav'));});
  $('#profileSwitch').hidden=!p;
  if (!p) { $('#sideName').textContent=state.user?.name||'Dhaari';$('#sideAvatar').textContent=(state.user?.name||'D').split(/\s+/).map(x=>x[0]).join('').slice(0,2).toUpperCase();$('#sideMeta').textContent=state.user?.role||'';renderBilling();renderRevenue();if(state.facilitator){renderFacilitator();renderStudents($('#studentSearch').value);}return; }
  const opps = state.opportunities || [];
  const open = opps.filter(o => o.eligible && !o.claimed);
  const potential = opps.filter(o => o.status === 'Potentially Eligible' || o.status === 'Insufficient Information');
  const isFac = state.user && state.user.role === 'faculty';

  $('#navFacilitator').hidden = state.user && state.user.role !== 'faculty' && state.user.role !== 'admin';
  $('#sideName').textContent = state.user && isFac ? state.user.name : p.name;
  $('#sideAvatar').textContent = (state.user && isFac ? state.user.name : p.name).split(/\s+/).map(x => x[0]).join('').slice(0, 2).toUpperCase();
  $('#sideMeta').textContent = isFac ? `Facilitator · viewing ${p.name}` : ['employer','ngo','school','admin'].includes(state.user?.role) ? `${state.user.role[0].toUpperCase()+state.user.role.slice(1)} account` : `Student · ${p.district || 'Setup needed'}`;
  $('#crumbState').textContent = p.state || 'India';
  $('#placeLabel').textContent = `${p.district || 'YOUR DISTRICT'}, ${p.state || 'INDIA'}`.toUpperCase();
  $('#todayLabel').textContent = new Date().toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).toUpperCase();
  $('#navMatchCount').textContent = open.length;
  $('#navAppCount').textContent = (state.applications || []).length;

  renderNextActionBanner(p, open, potential);
  renderJourneyStrip(p);
  if (state.facilitator) renderFacilitator();
  if(state.facilitator&&state.students.length)renderStudents($('#studentSearch').value);

  $('#homeOpportunities').innerHTML = [...open, ...potential].slice(0, 3).map((o, i) => `
    <article class="opp-card">
      <div class="opp-top">
        <span class="opp-icon ${i === 0 ? 'grant' : i === 1 ? '' : 'apprenticeship'}">${opportunityIcon(o)}</span>
        <span class="deadline-tag">Closes ${dateFmt(o.deadline)}</span>
      </div>
      <h3>${esc(o.title)}</h3>
      <div class="opp-org">${esc(o.org)} · <span class="status-badge ${esc(o.status)}">${o.eligible ? 'Eligible' : 'Potentially eligible'}</span></div>
      <div class="opp-footer">
        <span class="opp-amount">${money(o.amount)} <small>demo support</small></span>
        <button class="mini-action" data-view="opportunities">Details →</button>
      </div>
    </article>`).join('') || '<div class="empty-state">Complete your onboarding profile to unlock opportunity matches.</div>';

  $('#skillTags').innerHTML = (p.skills || []).slice(0, 6).map(s => `<span class="skill-chip">${esc(s)}</span>`).join('') || '<span class="geo-hint">No skills saved yet. Try Skill Discovery!</span>';
  $('#radarAmount').textContent = money(state.summary.value);
  $('#profileCompleteness').textContent = `${state.summary.completeness}%`;
  $('#dashboardTrackerSummary').textContent = `${(state.applications || []).length} tracked application(s) · ${(p.savedCareers || []).length} saved career(s)`;

  $('#matchSummary').textContent = `${state.summary.matched} eligible · ${state.summary.potential || 0} potentially eligible`;
  $('#matchValue').textContent = `Up to ${money(state.summary.value)} in eligible support`;
  $('#allCount').textContent = opps.length;
  $('#eligibleCount').textContent = open.length;
  $('#potentialCount').textContent = potential.length;
  $('#claimedCount').textContent = state.claims.length;
  $('#ledgerVerified').textContent = state.summary.verified;
  $('#ledgerEntitlements').textContent = state.claims.length;

  renderCareersHome();
  renderCareersExplore();
  renderOpps();
  renderTracker();
  renderLedger();
  renderEntitlements();
  renderBilling();
  renderRevenue();
  if (state.facilitator) {
    renderFacilitator();
    renderStudents($('#studentSearch').value);
  }
}

function renderNextActionBanner(p, open, potential) {
  let title = 'Explore your next career & learning roadmap';
  let sub = 'Save a career you like and start tracking its learning stages.';
  let btnText = 'Explore careers →';
  let targetView = 'careers';

  if (p.onboardingComplete === false || state.summary.completeness < 60) {
    title = 'Step 1: Complete your student profile';
    sub = `Your profile is ${state.summary.completeness}% complete. Add your location, education, and income range for accurate matching.`;
    btnText = 'Continue onboarding →';
    targetView = 'onboarding';
  } else if (!(p.skills && p.skills.length)) {
    title = 'Step 2: Discover your hidden skills';
    sub = 'Speak or type about your everyday activities so Dhaari can map them to careers.';
    btnText = 'Start Skill Discovery →';
    targetView = 'discover';
  } else if (open.length > 0 && (state.applications || []).length === 0) {
    title = `You qualify for ${open.length} opportunity match(es)!`;
    sub = `Start tracking "${open[0].title}" before the deadline on ${dateFmt(open[0].deadline)}.`;
    btnText = 'View opportunities →';
    targetView = 'opportunities';
  } else if (potential.length > 0) {
    title = `${potential.length} opportunity could match with more details`;
    sub = `Add missing info (${potential[0].missingFields.join(', ')}) to check full eligibility.`;
    btnText = 'Check details →';
    targetView = 'opportunities';
  }

  $('#nextActionBanner').innerHTML = `
    <div><strong>${esc(t(lang, 'nextActionTitle'))}: ${esc(title)}</strong><span>${esc(sub)}</span></div>
    <button class="primary-small" data-view="${targetView}">${esc(btnText)}</button>`;
}

function renderJourneyStrip(p) {
  const s1 = p.onboardingComplete !== false;
  const s2 = (p.skills && p.skills.length > 0);
  const s3 = (state.careers && state.careers.length > 0);
  const s4 = (state.applications && state.applications.length > 0) || (state.claims && state.claims.length > 0);
  const steps = [
    { label: 'Profile', done: s1 },
    { label: 'Skills', done: s2 },
    { label: 'Careers', done: s3 },
    { label: 'Apply', done: s4 }
  ];
  const firstPending = steps.findIndex(x => !x.done);
  $('#journeySteps').innerHTML = steps.map((st, idx) => {
    const cls = st.done ? 'done' : idx === firstPending ? 'current' : '';
    return `${idx > 0 ? `<span class="journey-connector ${steps[idx - 1].done ? 'done' : ''}"></span>` : ''}
      <span class="journey-step ${cls}"><i>${st.done ? '✓' : idx + 1}</i><small>${st.label}</small></span>`;
  }).join('');
}

function renderCareersHome() {
  $('#careerList').innerHTML = state.careers.slice(0, 3).map(c => `
    <article class="career-card">
      <span class="career-code">NCO ${esc(c.code)}</span>
      <h3>${esc(c.title)}</h3>
      <p>${esc(c.reason)}</p>
      <ul>${c.nextSteps.map(s => `<li>${esc(s)}</li>`).join('')}</ul>
      ${c.missingSkills.length ? `<div class="career-gap">Skill to build next: ${esc(c.missingSkills[0])}</div>` : ''}
    </article>`).join('') || '<div class="empty-state">Complete Skill Discovery to see personalised career paths.</div>';
}

function renderCareersExplore() {
  const saved = new Set((state.profile && state.profile.savedCareers) || []);
  $('#careersExploreGrid').innerHTML = state.careers.map(c => {
    const isSaved = saved.has(c.code);
    return `
      <article class="career-detail-card">
        <div class="career-detail-top">
          <span class="career-code">NCO ${esc(c.code)}</span>
          <button type="button" class="mini-chip" data-save-career="${esc(c.code)}">${isSaved ? '★ Saved' : '☆ Save career'}</button>
        </div>
        <h3>${esc(c.title)}</h3>
        <p class="career-meta-block">${esc(c.description)}</p>
        <div class="career-meta-block"><strong>Why it matches:</strong> ${esc(c.reason)}</div>
        <div class="career-meta-block"><strong>Skills you have:</strong> ${esc(c.matchedSkills.join(', ') || 'None yet')}</div>
        <div class="career-meta-block"><strong>Skills to develop:</strong> ${esc(c.missingSkills.join(', ') || 'All core skills matched!')}</div>
        <div class="career-meta-block"><strong>Qualifications:</strong> ${esc((c.qualifications || []).join(' · '))}</div>
        <div class="career-meta-block"><strong>Local jobs:</strong> ${esc((c.localOpportunities || []).join(' · '))}</div>
        <div class="career-actions">
          <button type="button" class="primary-small" data-roadmap="${esc(c.code)}">Open learning roadmap →</button>
        </div>
      </article>`;
  }).join('') || '<div class="empty-state">Add or discover skills first to explore career pathways.</div>';

  if (selectedRoadmapCode) renderLearningRoadmap(selectedRoadmapCode);
}

function renderLearningRoadmap(code) {
  const c = state.careers.find(x => x.code === code);
  const panel = $('#learningRoadmapPanel');
  if (!c || !c.learningPathway) { panel.hidden = true; return; }
  selectedRoadmapCode = code;
  const completed = new Set(((state.profile && state.profile.learningProgress) || {})[code] || []);
  const lp = c.learningPathway;

  panel.hidden = false;
  panel.innerHTML = `
    <div class="card-heading">
      <div><span class="eyebrow muted">LEARNING PATHWAY · ${esc(lp.estimatedDuration)}</span><h3>${esc(c.title)}</h3></div>
      <button type="button" class="outline-button" id="closeRoadmapBtn">Close</button>
    </div>
    <p class="card-intro"><strong>Training institutions:</strong> ${esc((lp.institutions || []).join(', '))}</p>
    <p class="geo-hint">Note: Course links to DIKSHA, SWAYAM, and Skill India Digital are sample pathway placeholders; live external course APIs are not connected.</p>
    <div class="stage-list">
      ${(lp.stages || []).map((st, idx) => `
        <div class="stage-row">
          <label>
            <input type="checkbox" data-stage-career="${esc(code)}" data-stage-idx="${idx}" ${completed.has(idx) ? 'checked' : ''}>
            <span><b>${esc(st.stage)}: ${esc(st.title)}</b><br><small>${esc(st.platform)} · ${esc(st.duration)} · ${esc(st.type)}</small></span>
          </label>
          <span class="status-pill">${completed.has(idx) ? 'Completed' : 'Planned'}</span>
        </div>`).join('')}
    </div>`;
  $('#closeRoadmapBtn').onclick = () => { selectedRoadmapCode = null; panel.hidden = true; };
}

function renderOpps() {
  let list = state.opportunities.slice();
  if (currentFilter === 'eligible') list = list.filter(o => o.eligible && !o.claimed);
  if (currentFilter === 'potential') list = list.filter(o => o.status === 'Potentially Eligible' || o.status === 'Insufficient Information');
  if (currentFilter === 'claimed') list = list.filter(o => o.claimed);
  if ($('#sortSelect').value === 'amount') list.sort((a, b) => b.amount - a.amount);
  else list.sort((a, b) => a.deadline.localeCompare(b.deadline));

  $('#opportunityList').innerHTML = list.map(o => {
    const claim = state.claims.find(c => c.opportunityId === o.id);
    const tracked = (state.applications || []).find(a => a.opportunityId === o.id);
    const potentialStatus = o.status === 'Potentially Eligible' || o.status === 'Insufficient Information';
    const badgeLabel = o.status === 'Eligible' ? 'Eligible' : potentialStatus ? (o.status === 'Insufficient Information' ? 'Needs more information' : 'Potentially eligible') : 'Not eligible';
    const reasonHtml = o.status === 'Eligible'
      ? `<b>✓ ${(o.passedReasons || [])[0] || 'Meets criteria'}</b><small>Closes ${dateFmt(o.deadline)} · Verified ${dateFmt(o.lastVerified || o.deadline)}</small>`
      : `<b>${potentialStatus ? '◐ Missing info' : '× Criteria not met'}</b><small>${esc(o.reasons[0] || '')}</small>`;

    const actionBtn = o.claimed
      ? `<button class="outline-button" disabled>Entitlement · ${esc(claim ? claim.id : '')}</button>`
      : o.eligible
        ? `<button class="primary-small" data-claim="${esc(o.id)}">Start entitlement →</button>`
        : potentialStatus
          ? `<button class="outline-button" data-view="profile">Complete profile →</button>`
          : '<button class="outline-button" disabled>Not eligible</button>';

    return `
      <article class="opportunity-row">
        <span class="row-icon">${opportunityIcon(o)}</span>
        <div class="row-main">
          <div class="type-label">${esc(o.type)} · ${esc(o.org)} · <span class="status-badge ${esc(o.status)}">${badgeLabel}</span></div>
          <h3>${esc(o.title)}</h3>
          <p>${esc(o.description)}</p>
          <p><small>Docs: ${esc((o.requiredDocuments || []).join(', '))} · Demo link: <a href="${esc(o.officialUrl || '#')}" target="_blank" rel="noopener">Official portal (demo)</a></small></p>
        </div>
        <div class="eligibility-cell ${o.eligible ? '' : 'no'}">${reasonHtml}</div>
        <div class="row-action">
          <div class="opp-amount">${money(o.amount)} <small>demo</small></div>
          ${actionBtn}
          <button type="button" class="text-link" data-track-opp="${esc(o.id)}">${tracked ? `Tracked (${esc(tracked.status)})` : '+ Save to tracker'}</button>
        </div>
      </article>`;
  }).join('') || '<div class="empty-state">No opportunities match this filter.</div>';
}

function renderTracker() {
  const apps = state.applications || [];
  $('#trackerList').innerHTML = apps.map(a => {
    const opp = state.opportunities.find(o => o.id === a.opportunityId) || {};
    const docs = opp.requiredDocuments || [];
    const checked = new Set(a.documentsChecked || []);
    return `
      <article class="tracker-card">
        <div class="tracker-head">
          <div>
            <span class="eyebrow muted">${esc(a.id)} · ${opp.deadline ? `DEADLINE ${dateFmt(opp.deadline)}` : ''}</span>
            <h3>${esc(a.opportunityTitle)}</h3>
          </div>
          <span class="status-pill">${esc(a.status)}</span>
        </div>
        <div class="tracker-controls">
          <div>
            <label class="eyebrow muted">APPLICATION STATUS</label>
            <select class="modal-input" data-app-status="${esc(a.opportunityId)}">
              ${APP_STATUSES.map(st => `<option value="${esc(st)}" ${a.status === st ? 'selected' : ''}>${esc(st)}</option>`).join('')}
            </select>
            <label class="eyebrow muted" style="display:block;margin-top:8px">NOTES</label>
            <input class="modal-input" data-app-notes="${esc(a.opportunityId)}" value="${esc(a.notes || '')}" placeholder="e.g. Submitted form at CSC">
          </div>
          <div class="doc-checklist">
            <span class="eyebrow muted">REQUIRED DOCUMENTS CHECKLIST</span>
            ${docs.map(d => `<label><input type="checkbox" data-app-doc="${esc(a.opportunityId)}" value="${esc(d)}" ${checked.has(d) ? 'checked' : ''}> ${esc(d)}</label>`).join('') || '<small>No specific documents listed.</small>'}
          </div>
        </div>
      </article>`;
  }).join('') || '<div class="empty-state">No applications tracked yet. Save an opportunity from the Opportunities tab to begin!</div>';
}

function renderLedger() {
  const c = state.chain;
  $('#chainStatus').textContent = c.valid ? 'Chain verified' : 'Chain integrity problem';
  $('#chainStatus').classList.toggle('chain-bad', !c.valid);
  $('#chainDetail').textContent = c.valid ? `${c.length} records · head ${shortHash(c.head)}` : `Record ${c.brokenAt + 1}: ${c.reason}`;
  $('#ledgerRows').innerHTML = state.ledger.slice(0, 14).map(r => `
    <tr>
      <td class="record-cell"><b>${esc(r.type)}</b><small>${esc(r.detail)}</small><small class="ledger-id" title="${esc(r.hash)}">${esc(r.id)} · ${esc(shortHash(r.hash))}${r.org ? ' · ' + esc(orgName(r.org)) : ''}</small></td>
      <td>${dateFmt(r.date)}</td>
      <td><span class="status-pill ${r.status === 'Recorded' ? 'recorded' : ''}">${esc(r.status)}</span></td>
      <td>⌁</td>
    </tr>`).join('') || '<tr><td colspan="4">No records yet.</td></tr>';
}

function renderEntitlements() {
  const attesters = state.orgs.filter(o => o.canAttest);
  $('#entitlementList').innerHTML = state.claims.map(c => {
    const done = c.attestations.map(a => a.orgId);
    const verified = done.length >= 2;
    const buttons = verified ? '<span class="status-pill">Release approved</span>'
      : attesters.filter(o => !done.includes(o.id)).map(o => `<button class="outline-button" data-attest="${esc(c.id)}" data-org="${esc(o.id)}">Confirm as ${esc(o.role.toLowerCase())}</button>`).join('');
    return `<div class="ent-row"><div><b>${esc(c.opportunity)}</b><small>${esc(c.id)} · ${money(c.amount)} · ${esc(c.status)}</small></div><div class="ent-attest">${done.length ? c.attestations.map(a => `<span>✓ ${esc(a.org)}</span>`).join('') : 'No confirmations yet'}</div><div class="ent-actions">${buttons}</div></div>`;
  }).join('') || '<div class="empty-state">Start an eligible entitlement to see its milestones here.</div>';
}

function renderFacilitator() {
  const f = state.facilitator;
  if (!f) return;
  $('#facStudents').textContent = f.students;
  $('#facAssist').textContent = f.needingAssistance || 0;
  $('#facDue').textContent = String(f.dueSoon).padStart(2, '0');
  $('#studentTotal').textContent = `${f.students} student${f.students === 1 ? '' : 's'}`;
  if (f.nextDeadline) {
    const d = new Date(f.nextDeadline.deadline);
    $('#nextDay').textContent = d.getDate();
    $('#nextMonth').innerHTML = `${d.toLocaleString('en-IN', { month: 'short' }).toUpperCase()}<br>${d.getFullYear()}`;
    $('#nextTitle').textContent = f.nextDeadline.title;
    $('#nextQualify').textContent = `${f.nextDeadline.qualifying} student${f.nextDeadline.qualifying === 1 ? '' : 's'} may qualify`;
  }
}

function renderStudents(filter = '') {
  const rows = state.students
    .slice()
    .sort((a, b) => (b.priorityScore || 0) - (a.priorityScore || 0))
    .filter(s => (s.name + ' ' + s.id + ' ' + s.district).toLowerCase().includes(filter.toLowerCase()));
  $('#studentList').innerHTML = rows.map(s => `
    <div class="student-row">
      <span class="student-avatar ${esc(s.color)}">${esc(s.initials)}</span>
      <span class="student-name">
        <b>${esc(s.name)}${s.needsAssistance ? '<span class="priority-pill">Needs help</span>' : ''}</b>
        <small>${esc(s.id)} · ${s.completeness ?? '–'}% profile</small>
      </span>
      <span class="student-class">Class ${esc(s.classLevel || '–')} · ${esc(s.district || '–')}</span>
      <span class="student-status">${esc((s.assistanceReasons && s.assistanceReasons[0]) || s.status)}</span>
      <button class="student-open" data-student="${esc(s.id)}" aria-label="Open ${esc(s.name)}">↗</button>
    </div>`).join('') || '<div class="empty-state">No students found.</div>';
}

const inr=value=>'₹'+Number(value||0).toLocaleString('en-IN');
function renderBilling(){
 if(!$('#billingSummary'))return;
 const b=state.billing;if(!b){$('#billingSummary').innerHTML='<div class="empty-state">Billing is available to verified organisation administrators.</div>';return;}
 const pay=b.payment||{},s=b.currentSubscription;
 $('#billingDemoBanner').innerHTML='<strong>Sandbox / demo mode:</strong> '+esc(pay.message||'No real payment is collected.')+' Essential student services remain free.';
 $('#billingSummary').innerHTML=`<article class="billing-stat-card"><span>CURRENT SUBSCRIPTION</span><b>${esc(s?.planName||'No active plan')}</b><small>${s?esc(s.status)+' · '+(s.expiresAt?dateFmt(s.expiresAt):'payment pending'):'Choose a plan'}</small></article><article class="billing-stat-card"><span>API USAGE THIS MONTH</span><b>${Number(b.apiUsage||0).toLocaleString('en-IN')}</b><small>${s?.limits?.apiRequests?Number(s.limits.apiRequests).toLocaleString('en-IN')+' included requests':'Usage limits by plan'}</small></article><article class="billing-stat-card"><span>REMAINING API REQUESTS</span><b>${s?.limits?.apiRequests?Math.max(0,s.limits.apiRequests-(b.apiUsage||0)).toLocaleString('en-IN'):'—'}</b><small>Current billing month</small></article>`;
 $('#billingPlans').innerHTML=(b.plans||[]).filter(p=>p.customerCategory===state.user?.role||(state.user?.role==='school'&&p.customerCategory==='institution')).map(p=>`<article class="billing-plan-card"><div class="eyebrow muted">${esc(p.customerCategory.toUpperCase())}</div><h3>${esc(p.name)}</h3><div class="billing-price">${inr(p.priceInr)}<small> / ${esc(p.billingPeriod)}</small></div><ul>${(p.features||[]).map(f=>'<li>'+esc(f)+'</li>').join('')}</ul><div class="billing-limit">Limits: ${esc(Object.entries(p.limits||{}).map(([k,v])=>k+': '+v).join(' · '))}</div><button class="primary-button" data-subscribe="${esc(p.id)}">Select / change plan →</button></article>`).join('')||'<div class="empty-state">No plans configured for this category.</div>';
 const rows=[...(b.invoices||[]).map(i=>({id:i.invoice_number,sub:i.id,status:i.status,amount:i.amount_inr,date:i.issued_at})),...(b.transactions||[]).map(t=>({id:t.id,sub:t.description,status:t.status,amount:t.amount_inr,date:t.created_at}))].sort((a,z)=>String(z.date).localeCompare(String(a.date)));
 $('#billingRows').innerHTML=rows.map(r=>'<tr><td><b>'+esc(r.id)+'</b><small>'+esc(r.sub||'Invoice')+'</small></td><td>'+esc(dateFmt(r.date))+'</td><td>'+esc(r.status)+'</td><td>'+inr(r.amount)+'</td></tr>').join('')||'<tr><td colspan="4">No billing records yet.</td></tr>';
}
function renderRevenue(){
 if(!$('#revenueSummary')||!adminCan('finance'))return;
 const r=state.revenue;if(!r)return;
 $('#revenueDemoBanner').innerHTML='<strong>Payment mode: '+esc(r.payment?.mode||'sandbox_demo')+'.</strong> '+esc(r.payment?.message||'Demo only. Actual received revenue counts successful payments and unsettled refunds only.');
 const tiles=[['ACTUAL RECEIVED',inr(r.actualReceivedInr)],['PENDING PAYMENTS',inr(r.pendingPaymentsInr)],['PROJECTED RECURRING',inr(r.projectedRecurringInr)],['SUCCESSFUL PAYMENTS',r.successfulPayments],['FAILED PAYMENTS',r.failedPayments],['REFUNDS COMPLETED',inr(r.refundsInr)],['REFUNDS PENDING',inr(r.pendingRefundsInr)],['ACTIVE SUBSCRIPTIONS',r.activeSubscriptions],['EXPIRED SUBSCRIPTIONS',r.expiredSubscriptions]];
 $('#revenueSummary').innerHTML=tiles.map(([a,v])=>'<article class="billing-stat-card"><span>'+a+'</span><b>'+v+'</b></article>').join('');
 $('#revenueCategories').innerHTML=[['Employers',r.employerSubscriptionRevenueInr],['NGOs',r.ngoSubscriptionRevenueInr],['Schools & institutions',r.institutionalSubscriptionRevenueInr],['Marketplace commission',r.marketplaceCommissionRevenueInr]].map(([a,v])=>'<div class="revenue-category"><span>'+a+'</span><b>'+inr(v)+'</b></div>').join('');
}

function renderMentorships(){
 const rows=state.mentorships||[];
 $('#mentorshipList').innerHTML=rows.map(m=>`<article class="billing-stat-card"><b>${esc(m.student_name||m.faculty_name||m.id)}</b><small>${esc(m.id)} · ${esc(m.condition_type)} · ${esc(m.status)}</small>${m.status==='Pending'&&state.user.role==='student'?`<div class="form-actions"><label><input type="checkbox" data-guardian="${esc(m.id)}"> Guardian consent (required if under 18)</label><button class="primary-small" data-mentor-respond="${esc(m.id)}" data-accept="true">Accept</button><button class="outline-button" data-mentor-respond="${esc(m.id)}" data-accept="false">Decline</button></div>`:''}${m.status==='Active'&&(state.user.role==='faculty'||state.user.role==='admin')?`<button class="outline-button" data-mentor-revoke="${esc(m.id)}">End mentorship</button>`:''}</article>`).join('')||'<div class="empty-state">No mentorship requests or assignments yet.</div>';
 $('#facultyMentorRequestCard').hidden=state.user.role!=='faculty';
}

async function renderLearningLibrary(){
 const box=$('#learningVideoList');box.innerHTML='<div class="empty-state">Loading published resources…</div>';
 try{const {videos=[]}=await api('/api/videos/public');box.innerHTML=videos.map(v=>`<article class="billing-stat-card"><b>${esc(v.title)}</b><small>${esc(v.subject)} · ${esc(v.topic)} · ${esc(v.language)} · ${esc(v.educationLevel)} · ${esc(v.facultyName)}</small><p>${esc(v.description||'')}</p><button class="outline-button" data-resource-load="${esc(v.id)}">Load video</button><video controls preload="none" width="100%" data-resource-player="${esc(v.id)}" hidden></video><button class="outline-button" data-report-video="${esc(v.id)}">Report this resource</button></article>`).join('')||'<div class="empty-state">No free resources are published in your language yet.</div>';for(const v of videos){document.querySelector(`[data-resource-load="${v.id}"]`)?.addEventListener('click',async e=>{const response=await fetch(apiUrl(v.streamUrl),{headers:{Authorization:`Bearer ${authToken}`}});if(!response.ok){toast('Unable to load this learning resource.');return;}const blob=await response.blob(),player=document.querySelector(`[data-resource-player="${v.id}"]`);player.src=URL.createObjectURL(blob);player.hidden=false;e.currentTarget.hidden=true;});}}catch(e){box.textContent=errorText(e);}
}

function renderOrgApiRequest(r){
 const statusMessages={
  'Pending Review':'Your request has been submitted and is awaiting administrator review.',
  'Under Review':'An administrator is reviewing your API access request.',
  Approved:'Approved. Your organisation administrator can generate an API credential below.',
  Rejected:'This request was not approved. See the administrator note below.',
  'Additional Information Required':'Action needed. Review the administrator note and submit a new request with the requested details.'
 };
 const requested=JSON.parse(r.requested_scopes_json||'[]'),approved=JSON.parse(r.approved_scopes_json||'[]');
 return `<article class="billing-stat-card api-request-card"><b>${esc(r.status)}</b><small>${esc(r.id)} · Organisation verification: ${esc(r.org_verification_status)} · Submitted ${esc(dateFmt(r.created_at))}</small><div class="api-review-notice" role="status" aria-live="polite" data-status="${esc(r.status)}"><strong>API access update</strong>${esc(statusMessages[r.status]||'Your API access request status was updated.')}${r.review_reason?`<p><b>Administrator note:</b> ${esc(r.review_reason)}</p>`:''}${r.reviewed_at?`<p>Reviewed ${esc(dateFmt(r.reviewed_at))}</p>`:''}</div><dl class="api-request-details"><div><dt>Purpose</dt><dd>${esc(r.purpose)}</dd></div><div><dt>Expected usage</dt><dd>${esc(r.expected_usage)}</dd></div><div><dt>Systems</dt><dd>${esc(r.systems)}</dd></div><div><dt>Requested permissions</dt><dd>${esc(requested.join(', ')||'None')}</dd></div>${r.additional_info?`<div><dt>Additional information</dt><dd>${esc(r.additional_info)}</dd></div>`:''}${approved.length?`<div><dt>Approved permissions</dt><dd>${esc(approved.join(', '))}</dd></div>`:''}${r.rate_limit_per_min?`<div><dt>Rate limit</dt><dd>${esc(r.rate_limit_per_min)} requests per minute</dd></div>`:''}${r.usage_restrictions?`<div><dt>Usage restrictions</dt><dd>${esc(r.usage_restrictions)}</dd></div>`:''}</dl></article>`;
}

async function renderWorkspace(){
 const u=state.user,org=(state.orgs||[]).find(o=>o.id===u.orgId),faculty=u.role==='faculty';
 $('#workspaceTitle').innerHTML=faculty?'Faculty<br><em>workspace.</em>':`${esc(u.role[0].toUpperCase()+u.role.slice(1))}<br><em>workspace.</em>`;
 $('#workspaceIntro').textContent=faculty?'Review verification, mentorship assignments, and learning resources.':`Organisation status, billing, and API tools for ${org?.name||'your organisation'}.`;
 $('#workspaceStatus').innerHTML=faculty?`<article class="billing-stat-card"><span>FACULTY VERIFICATION</span><b>${esc(u.verificationStatus||'Pending')}</b><small>Qualification status is reviewed by an administrator.</small></article>`:`<article class="billing-stat-card"><span>ORGANISATION</span><b>${esc(org?.name||'Not linked')}</b><small>${esc(org?.verification_status||'Pending verification')}</small></article><article class="billing-stat-card"><span>ACCOUNT TYPE</span><b>${esc(u.role)}</b><small>${u.orgAdmin?'Organisation administrator':'Organisation member'}</small></article>`;
 $('#workspaceVerificationLink').hidden=!['student','faculty','ngo','employer','school'].includes(u.role);
 $('#orgApiCard').hidden=!u.orgAdmin||!['employer','ngo'].includes(u.role)||!org;
 $('#orgFeaturesUnavailable').hidden=!['ngo','employer','school'].includes(u.role);
 $('#facultyVideosCard').hidden=!faculty||u.verificationStatus!=='Verified';
 $('#workspaceNotice').textContent=faculty&&u.verificationStatus!=='Verified'?'Video uploads remain disabled until the verification record confirms the qualification.':!faculty?'Programme, recruitment, and institutional analytics functions without persistent APIs are marked unavailable.':'';
 if(!faculty&&org&&u.orgAdmin&&['employer','ngo'].includes(u.role)){
  try{
   const [clientData,reqData,docs]=await Promise.all([api('/api/org-api/clients'),api('/api/org-api/integration-requests'),api('/api/docs')]);
   state.apiClients=clientData.clients||[];
   const requests=reqData.requests||[];
   $('#orgApiRequests').innerHTML=requests.map(renderOrgApiRequest).join('')||'<div class="empty-state">No API access requests yet.</div>';
   const approved=requests.filter(r=>r.status==='Approved'&&r.org_verification_status==='Verified');
   $('#orgApiForm').hidden=!approved.length;
   $('#orgApiForm').elements.approvalRequestId.innerHTML=approved.map(r=>`<option value="${esc(r.id)}">${esc(r.id)} · ${esc(JSON.parse(r.approved_scopes_json||'[]').join(', '))}</option>`).join('');
   $('#orgApiClients').innerHTML=state.apiClients.map(c=>`<article class="billing-stat-card"><b>${esc(c.name)}</b><small>${esc(c.key_prefix)}… · ${esc(c.status)} · ${esc(c.rate_limit_per_min)} req/min · ${esc(c.total_requests)} requests · Created ${esc(dateFmt(c.created_at))} · Last used ${esc(c.last_used_at?dateFmt(c.last_used_at):'Never')}</small><small>Scopes: ${esc(JSON.parse(c.scopes_json||'[]').join(', '))}</small>${c.status==='Active'?`<button class="outline-button" data-revoke-api="${esc(c.id)}">Revoke credential</button>`:''}</article>`).join('')||'<div class="empty-state">No API credentials created.</div>';
   $('#apiDocsContent').innerHTML=`<p>${esc(docs.authentication)}</p>${docs.endpoints.map(x=>`<h4>${esc(x.method)} ${esc(x.path)}</h4><p>${esc(x.description)} Permission: <code>${esc(x.permission)}</code></p>`).join('')}<pre><code>curl -H "X-API-Key: YOUR_SERVER_SIDE_SECRET" https://your-dhaari-host/api/v1/opportunities</code></pre><p>Errors: 401 unauthorised, 403 missing permission, 429 rate limit. Keys are shown once only. Never put keys in browser JavaScript or URLs.</p>`;
  }catch(err){$('#orgApiClients').textContent=errorText(err);}
 }
 if(faculty)$('#facultyVideosList').innerHTML=(state.videos||[]).map(v=>`<div class="billing-stat-card"><b>${esc(v.title)}</b><small>${esc(v.subject)} · ${esc(v.topic)} · ${esc(v.status)}</small></div>`).join('')||'<div class="empty-state">No uploaded learning resources.</div>';
}

async function renderVerificationView(){
 const u=state.user;if(!u)return;
 const form=$('#verificationSubmitForm'),orgAccount=['ngo','employer','school'].includes(u.role),faculty=u.role==='faculty';
 $('#verificationRegistrationField').hidden=!orgAccount;$('#verificationRepresentativeField').hidden=!orgAccount;$('#verificationOrgFileLabel').hidden=!orgAccount;$('#verificationQualificationFileLabel').hidden=!faculty;
 form.elements.registrationNumber.required=orgAccount;form.elements.representativeName.required=orgAccount;form.elements.registrationFile.required=orgAccount;form.elements.qualificationFile.required=faculty;
 $('#verificationIdentityFileLabel').firstChild.textContent=orgAccount?'Authorised representative identity document (PDF/JPG/PNG)':faculty?'Faculty identity document scan (PDF/JPG/PNG)':'Identity document scan (PDF/JPG/PNG)';
 const box=$('#verificationStatusList');box.innerHTML='<div class="empty-state">Loading verification status…</div>';
 try{
  const data=await api('/api/verification/status'),requests=data.requests||[];
  const latest=requests[0];$('#verificationSubmitCard').hidden=latest?.status==='Verified';
  if(latest&&['Pending','Under Review'].includes(latest.status))$('#verificationFormNotice').textContent='Your existing request is under review. You can use this form to attach any remaining supporting documents to that request.';
  const entries=requests.map(r=>`<article class="billing-stat-card"><span>VERIFICATION STATUS</span><b>${esc(r.status)}</b><small>${esc(r.id)} · ${esc(r.role)} · ${esc(dateFmt(r.created_at))}</small>${r.identity_doc_last4?`<small>${esc(r.identity_doc_type||'ID')} ending in •••• ${esc(r.identity_doc_last4)}</small>`:''}${r.review_reason?`<p>Review update: ${esc(r.review_reason)}</p>`:''}${r.additional_info_note?`<p>Additional information: ${esc(r.additional_info_note)}</p>`:''}<small>Documents received: ${esc(r.documents.map(d=>d.document_type).join(', ')||'None yet')}</small></article>`).join('');
  const deletion=requests.some(r=>r.documents.length)?'<button class="outline-button" data-delete-my-documents>Delete my submitted document files</button><small>Deletes document bytes and organisation API keys; verification/audit history remains.</small>':'';
  box.innerHTML=(entries||`<article class="billing-stat-card"><span>ACCOUNT VERIFICATION</span><b>${esc(u.verificationStatus||'Pending')}</b><small>Submit identity documents for administrator review.</small></article>`)+deletion;
 }catch(e){box.textContent=errorText(e);}
}

function filePayload(file){return new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve({fileName:file.name,mimeType:file.type,base64Data:String(reader.result).split(',')[1]});reader.onerror=reject;reader.readAsDataURL(file);});}
async function submitVerificationForm(e){
 e.preventDefault();const form=e.currentTarget,u=state.user,orgAccount=['ngo','employer','school'].includes(u.role),faculty=u.role==='faculty';const submit=form.querySelector('button[type="submit"]');submit.disabled=true;submit.textContent='Encrypting and submitting…';$('#verificationFormNotice').textContent='';
 try{
  const identity=form.elements.identityFile.files[0],registration=form.elements.registrationFile.files[0],qualification=form.elements.qualificationFile.files[0],income=form.elements.incomeFile.files[0];
  for(const file of [identity,registration,qualification,income].filter(Boolean)){if(file.size>10*1024*1024)throw new Error(`${file.name} is larger than 10 MB.`);if(!['application/pdf','image/jpeg','image/png'].includes(file.type))throw new Error(`${file.name} must be a PDF, JPG or PNG.`);}
  const details={identityDocType:form.elements.identityDocType.value,governmentDocumentId:form.elements.governmentDocumentId.value.trim(),registrationNumber:form.elements.registrationNumber.value.trim(),representativeName:form.elements.representativeName.value.trim(),institutionName:orgAccount?form.elements.representativeName.value.trim():(state.orgs||[]).find(o=>o.id===u.orgId)?.name||'',qualificationDocRef:faculty?'qualification attached':'',orgDocRef:orgAccount?'registration attached':'',privacyConsent:form.elements.privacyConsent.checked};
  if(orgAccount&&(!details.registrationNumber||!details.representativeName))throw new Error('Organisation registration ID and representative name are required.');
  const result=await api('/api/verification/submit',{method:'POST',body:JSON.stringify(details)}),requestId=result.request.id;
  const uploads=[{file:identity,type:orgAccount?'representative_identity':'identity'},...(registration?[{file:registration,type:'registration'}]:[]),...(qualification?[{file:qualification,type:'qualification'}]:[]),...(income?[{file:income,type:'income'}]:[])];
  for(const item of uploads){const data=await filePayload(item.file);await api('/api/verification/documents',{method:'POST',body:JSON.stringify({requestId,documentType:item.type,...data})});}
  form.reset();await renderVerificationView();await refresh();showView('verification');toast('Encrypted documents submitted for administrator review.');
 }catch(err){$('#verificationFormNotice').textContent=errorText(err);}
 finally{submit.disabled=false;submit.textContent='Submit securely for review →';}
}

function renderAdminApiRequest(r){
 const requested=JSON.parse(r.requested_scopes_json||'[]'),approved=JSON.parse(r.approved_scopes_json||'[]');
 const canReview=['Pending Review','Under Review','Additional Information Required'].includes(r.status);
 const approvalBlocked=r.org_verification_status!=='Verified';
 return `<article class="billing-stat-card api-admin-request"><b>${esc(r.org_name)} · ${esc(r.org_type)} · ${esc(r.status)}</b><small>${esc(r.id)} · Submitted ${esc(dateFmt(r.created_at))} · Organisation verification: ${esc(r.org_verification_status)}</small><dl class="api-request-details"><div><dt>Requested by</dt><dd>${esc(r.requester_name)}</dd></div><div><dt>Contact</dt><dd>${esc(r.requester_email||'No email')} · ${esc(r.requester_mobile||'No phone')}</dd></div><div><dt>Purpose</dt><dd>${esc(r.purpose)}</dd></div><div><dt>Expected usage</dt><dd>${esc(r.expected_usage)}</dd></div><div><dt>Systems</dt><dd>${esc(r.systems)}</dd></div><div><dt>Requested permissions</dt><dd>${esc(requested.join(', ')||'None')}</dd></div>${r.additional_info?`<div><dt>Additional information</dt><dd>${esc(r.additional_info)}</dd></div>`:''}${approved.length?`<div><dt>Approved permissions</dt><dd>${esc(approved.join(', '))}</dd></div>`:''}${r.rate_limit_per_min?`<div><dt>Rate limit</dt><dd>${esc(r.rate_limit_per_min)} requests per minute</dd></div>`:''}${r.usage_restrictions?`<div><dt>Usage restrictions</dt><dd>${esc(r.usage_restrictions)}</dd></div>`:''}${r.reviewed_at?`<div><dt>Decision date</dt><dd>${esc(dateFmt(r.reviewed_at))}${r.reviewer_name?` · ${esc(r.reviewer_name)}`:''}</dd></div>`:''}</dl>${r.review_reason?`<div class="api-review-notice" data-status="${esc(r.status)}"><strong>Decision note</strong>${esc(r.review_reason)}</div>`:''}${canReview?`<label>Decision note shown to organisation<textarea data-api-reason="${esc(r.id)}" maxlength="1000" required placeholder="Explain approval, rejection, or information requested">${esc(r.review_reason||'')}</textarea></label><label>Rate limit (requests/min)<input data-api-rate="${esc(r.id)}" type="number" min="1" max="10000" value="${esc(r.rate_limit_per_min||60)}"></label><label>Usage restrictions (optional)<textarea data-api-restrictions="${esc(r.id)}" maxlength="1000" placeholder="Approved environment, data handling, or other limits">${esc(r.usage_restrictions||'')}</textarea></label><fieldset><legend>Permissions to approve (only requested permissions)</legend><label><input type="checkbox" data-api-scope="read:opportunities" data-api-request="${esc(r.id)}" ${requested.includes('read:opportunities')?'checked':''}> read:opportunities</label><label><input type="checkbox" data-api-scope="read:analytics" data-api-request="${esc(r.id)}" ${requested.includes('read:analytics')?'checked':''}> read:analytics</label></fieldset>${approvalBlocked?'<p class="form-hint">Approval is disabled until organisation verification is complete.</p>':''}<div class="form-actions"><button class="outline-button" data-api-decision="${esc(r.id)}" data-status="Under Review">Mark under review</button><button class="primary-small" data-api-decision="${esc(r.id)}" data-status="Approved" ${approvalBlocked?'disabled':''}>Accept &amp; approve</button><button class="outline-button" data-api-decision="${esc(r.id)}" data-status="Rejected">Reject access</button><button class="outline-button" data-api-decision="${esc(r.id)}" data-status="Additional Information Required">Request information</button></div>`:''}</article>`;
}

const ADMIN_PERMISSION_LABELS={verification:'Verification review',api_review:'API review',content:'Content moderation',credentials:'Credential revocation',finance:'Finance (maker)',audit:'Audit log'};
function adminCan(permission){return state.user?.role==='admin'&&(state.user.adminLevel==='superadmin'||(state.user.adminPermissions||[]).includes(permission));}
let adminAuditBefore=null;
function auditQuery(more){const f=$('#adminAuditFilterForm');const q=new URLSearchParams();if(f){const v=n=>f.elements[n].value.trim();if(v('action'))q.set('action',v('action'));if(v('actor'))q.set('actor',v('actor'));if(v('from'))q.set('from',v('from')+'T00:00:00.000Z');if(v('to'))q.set('to',v('to')+'T23:59:59.999Z');}if(more&&adminAuditBefore)q.set('before',adminAuditBefore);return '/api/admin/audit-logs'+(q.toString()?'?'+q:'');}
function renderAuditEntries(logs){return (logs||[]).map(l=>`<div class="billing-stat-card"><b>#${esc(l.id)} · ${esc(l.action)}</b><small>${esc(l.actor_role||'system')} ${esc(l.actor_id||'')} · ${esc(l.target_type||'')} ${esc(l.target_id||'')} · ${esc(l.created_at)}</small>${l.detail?`<small>${esc(l.detail)}</small>`:''}</div>`).join('');}
async function loadAdminAudit(more){
 const r=await api(auditQuery(more));adminAuditBefore=r.nextBefore;
 const html=renderAuditEntries(r.logs);
 if(more)$('#adminAuditList').insertAdjacentHTML('beforeend',html);else $('#adminAuditList').innerHTML=html||'<div class="empty-state">No audit entries match.</div>';
 $('#adminAuditMoreBtn').hidden=!r.nextBefore;
 $('#adminAuditReview').innerHTML=r.lastReview?`<strong>Last review:</strong> ${esc(r.lastReview.created_at)} up to entry #${esc(r.lastReview.target_id)} · ${esc(r.lastReview.detail||'')} · <strong>${esc(r.unreviewedSinceLastReview)}</strong> entries since.`:`<strong>The audit log has never been reviewed.</strong> ${esc(r.unreviewedSinceLastReview)} entries waiting.`;
}
function renderApproval(a,owner){
 const payload=a.payload||{};const detail=a.action_type==='billing_plan'?`${payload.name} · ₹${payload.priceInr}/${payload.billingPeriod}`:a.action_type==='refund'?`Transaction ${payload.transactionId} → ${payload.status}`:`Payout ${payload.payoutId}${payload.providerReference?' · ref '+payload.providerReference:''}`;
 const pending=a.status==='Pending';
 return `<article class="billing-stat-card"><b>${esc(a.label)} · ${esc(a.status)}${a.amount_inr!=null?' · ₹'+esc(a.amount_inr):''}</b><small>${esc(a.id)} · ${esc(detail)}</small><small>Requested by ${esc(a.requester_name)} (${esc(a.requester_email||'')}) · ${esc(a.created_at)} · Reason: ${esc(a.request_reason)}</small>${a.decided_at?`<small>Decided ${esc(a.decided_at)}${a.decider_name?' by '+esc(a.decider_name):''} · ${esc(a.decision_reason||'')}</small>`:''}${pending&&owner?`<label>Decision note<textarea data-approval-reason="${esc(a.id)}" maxlength="1000"></textarea></label><div class="form-actions"><button class="primary-small" data-approval-decide="${esc(a.id)}" data-status="Approved">Approve and execute</button><button class="outline-button" data-approval-decide="${esc(a.id)}" data-status="Rejected">Reject</button></div>`:''}${pending&&!owner&&a.requested_by===state.user.id?`<div class="form-actions"><button class="outline-button" data-approval-cancel="${esc(a.id)}">Cancel request</button></div>`:''}</article>`;
}
function permissionChecks(name,selected,disabled){return `<fieldset class="permission-grid"><legend>Permissions</legend>${Object.entries(ADMIN_PERMISSION_LABELS).map(([k,v])=>`<label class="checkbox-row"><input type="checkbox" data-perm-for="${esc(name)}" value="${k}"${selected.includes(k)?' checked':''}${disabled?' disabled':''}> ${esc(v)}</label>`).join('')}</fieldset>`;}

async function loadAdminWorkspace(){
 try{
  const owner=state.user.adminLevel==='superadmin';
  const show=(id,on)=>{const el=$(id);if(el)el.hidden=!on;};
  show('#adminVerificationCard',adminCan('verification'));show('#adminApiRequestsCard',adminCan('api_review'));show('#adminApiClientsCard',adminCan('api_review'));
  show('#adminAuditCard',adminCan('audit'));show('#adminVideoCard',adminCan('content'));show('#adminApprovalsCard',owner||adminCan('finance'));
  show('#adminRevenueBtn',adminCan('finance'));show('#adminAuditReviewForm',owner);
  $('#adminPermissionSummary').textContent=owner?'Signed in as platform owner: every permission plus owner-only controls.':`Your permissions: ${(state.user.adminPermissions||[]).map(p=>ADMIN_PERMISSION_LABELS[p]||p).join(', ')||'none — ask the platform owner to grant access'}.`;
  const skip=Promise.resolve(null);
  const [ver,requests,clients,activity,approvals]=await Promise.all([adminCan('verification')?api('/api/admin/verifications'):skip,adminCan('api_review')?api('/api/admin/api-integration-requests'):skip,adminCan('api_review')?api('/api/admin/api-clients'):skip,adminCan('api_review')?api('/api/admin/api-activity'):skip,(owner||adminCan('finance'))?api('/api/admin/approvals'):skip]);
  if(ver){
  $('#adminVerificationList').innerHTML=(ver.requests||[]).map(r=>`<article class="billing-stat-card"><b>${esc(r.applicant_name)} · ${esc(r.role)}${r.overdue?`<span class="badge-overdue">Overdue · ${esc(r.ageHours)}h / SLA ${esc(r.slaHours)}h</span>`:''}</b><small>${esc(r.id)} · ${esc(r.status)} · ${esc(r.identity_doc_type||'ID type not given')} · ID ending •••• ${esc(r.government_id_last4||'----')}</small><small>${esc(r.institution_name||r.org_doc_ref||r.representative_name||'')} · Documents: ${esc(r.documents.map(d=>d.document_type).join(', ')||'none')}</small><div class="form-actions">${r.documents.map(d=>`<button class="outline-button" data-doc-download="${esc(d.id)}">Review ${esc(d.document_type)} (${esc(d.mime_type)})</button>`).join('')}</div>${['Pending','Under Review','Rejected','Additional Information Required'].includes(r.status)?`<label>Decision/review note<textarea data-review-reason="${esc(r.id)}" maxlength="1000" required>${esc(r.review_reason||'')}</textarea></label><div class="form-actions"><button class="outline-button" data-verification-decision="${esc(r.id)}" data-status="Under Review">Mark under review</button><button class="primary-small" data-verification-decision="${esc(r.id)}" data-status="Verified">Approve</button><button class="outline-button" data-verification-decision="${esc(r.id)}" data-status="Rejected">Reject</button><button class="outline-button" data-verification-decision="${esc(r.id)}" data-status="Additional Information Required">Request more information</button></div>`:`<small>Reviewed ${esc(r.reviewed_at||'')} · ${esc(r.review_reason||'')}</small>`}</article>`).join('')||'<div class="empty-state">No verification requests.</div>';
  }
  if(requests){
  $('#adminApiRequests').innerHTML=(requests.requests||[]).map(renderAdminApiRequest).join('')||'<div class="empty-state">No API access requests.</div>';
  $('#adminApiClients').innerHTML=(clients.clients||[]).map(c=>`<article class="billing-stat-card"><b>${esc(c.org_name)} · ${esc(c.name)}</b><small>${esc(c.id)} · ${esc(c.key_prefix)}… · ${esc(c.status)} · ${esc(c.rate_limit_per_min)} req/min · last used ${esc(c.last_used_at||'Never')}</small><small>Scopes: ${esc(JSON.parse(c.scopes_json||'[]').join(', '))} · Approval ${esc(c.approval_request_id||'none')}</small>${c.status==='Active'?`<button class="outline-button" data-admin-revoke-api="${esc(c.id)}">Revoke key</button>`:''}</article>`).join('')||'<div class="empty-state">No organisation API keys.</div>';
  $('#adminApiActivity').innerHTML=(activity.logs||[]).map(l=>`<div class="billing-stat-card"><b>${esc(l.org_name||'Unknown organisation')} · ${esc(l.status_code)} ${esc(l.method)} ${esc(l.path)}</b><small>${esc(l.client_name||'Revoked/missing client')} · ${esc(l.created_at)}</small></div>`).join('')||'<div class="empty-state">No API activity recorded.</div>';
  }
  if(approvals){$('#adminApprovalsNote').textContent=`Administrators' refunds and payouts above ₹${approvals.thresholdInr} and every billing-plan change wait here for the platform owner. The requester can never approve their own request.`;$('#adminApprovalsList').innerHTML=(approvals.approvals||[]).map(a=>renderApproval(a,owner)).join('')||'<div class="empty-state">No finance approval requests.</div>';}
  if(adminCan('audit'))await loadAdminAudit(false);
  if(adminCan('content')){
  const videos=state.videos||[];$('#adminVideoList').innerHTML=videos.map(v=>`<article class="billing-stat-card"><b>${esc(v.title)}</b><small>${esc(v.subject)} · ${esc(v.faculty_name||'educator')} · ${esc(v.status)} · reports ${v.report_count||0}</small><div class="form-actions">${['Published','Unpublished','Removed'].map(s=>`<button class="outline-button" data-moderate-video="${esc(v.id)}" data-video-status="${s}">${s}</button>`).join('')}</div></article>`).join('')||'<div class="empty-state">No uploaded videos to review.</div>';
  }
  $('#adminPrivilegeCard').hidden=!owner;$('#developerKeysCard').hidden=!owner;
  if(owner){const [admins,keys,devActivity,settings]=await Promise.all([api('/api/admin/admins'),api('/api/admin/developer-keys'),api('/api/admin/developer-api-activity'),api('/api/admin/settings')]);$('#adminAccountsList').innerHTML=admins.admins.map(a=>{const isOwner=a.admin_level==='superadmin',revoked=a.status==='Revoked';return `<article class="billing-stat-card"><b>${esc(a.name)} · ${isOwner?'platform owner':revoked?'revoked':'administrator'}</b><small>${esc(a.email)} · ${esc(a.id)} · last sign-in ${esc(a.last_sign_in_at||'never')}</small>${isOwner?'<small>Holds every permission. Transfer ownership with the local admin:transfer-owner command.</small>':`${permissionChecks(a.id,a.permissions||[],false)}<div class="form-actions"><button class="outline-button" data-admin-save-perms="${esc(a.id)}"${revoked?' data-reinstate="true"':''}>${revoked?'Reinstate with these permissions':'Save permissions'}</button>${revoked?'':`<button class="outline-button" data-admin-revoke="${esc(a.id)}">Revoke admin access</button>`}</div>`}</article>`;}).join('')||'<div class="empty-state">No administrators.</div>';const setting=(k,d)=>settings.settings.find(x=>x.key===k)?.value??d;const sf=$('#adminSettingsForm').elements;sf.documentRetentionDays.value=setting('document_retention_days',365);sf.financeApprovalThresholdInr.value=setting('finance_approval_threshold_inr',0);sf.verificationSlaHours.value=setting('verification_sla_hours',48);$('#developerKeysList').innerHTML=keys.keys.map(k=>`<article class="billing-stat-card"><b>${esc(k.name)} · ${esc(k.status)}</b><small>${esc(k.key_prefix)}… · ${esc(k.created_at)} · Last used ${esc(k.last_used_at||'Never')} · ${esc(JSON.parse(k.scopes_json||'[]').join(', '))}</small>${k.status==='Active'?`<button class="outline-button" data-developer-revoke="${esc(k.id)}">Revoke developer key</button>`:''}</article>`).join('')||'<div class="empty-state">No platform developer credentials.</div>';$('#developerApiActivity').innerHTML=devActivity.logs.map(l=>`<div class="billing-stat-card"><b>${esc(l.key_name)} · ${esc(l.status_code)} ${esc(l.method)} ${esc(l.path)}</b><small>${esc(l.key_prefix)}… · ${esc(l.created_at)}</small></div>`).join('')||'<div class="empty-state">No developer API activity.</div>';}
 }catch(e){$('#adminPermissionSummary').textContent=errorText(e);}
}

// === SKILL DISCOVERY ===
function renderDiscoverView() {
  $('#guidedPrompts').innerHTML = GUIDED_PROMPTS.map(p => `<button type="button" class="prompt-chip" data-prompt="${esc(p)}">+ ${esc(p)}</button>`).join('');
  if (!$('#skillDemoNotice').textContent) {
    $('#skillDemoNotice').innerHTML = '<strong>AI Skill Extraction (Demo Mode):</strong> No external LLM API key is configured; skills are extracted transparently using keyword and follow-up rules.';
  }
  renderCandidates();
}

function renderCandidates() {
  const box = $('#skillCandidatesList');
  if (!discoveredCandidates.length) {
    box.innerHTML = '<div class="empty-state">Describe what you do on the left and tap "Find my skills".</div>';
    $('#confirmSkillsBtn').hidden = true;
    return;
  }
  box.innerHTML = discoveredCandidates.map((c, idx) => `
    <div class="candidate-card">
      <div class="candidate-head">
        <b>${esc(c.label)}</b>
        <span class="conf-pill">${Math.round((c.confidence || 0.8) * 100)}% confidence</span>
      </div>
      <p class="geo-hint">${esc(c.explanation)}</p>
      <div class="candidate-evidence">Evidence: "${esc(c.evidence)}"</div>
      <div class="candidate-controls">
        <label>Level:
          <select data-cand-prof="${idx}">
            <option value="Beginner" ${c.proficiency === 'Beginner' ? 'selected' : ''}>Beginner</option>
            <option value="Intermediate" ${c.proficiency === 'Intermediate' ? 'selected' : ''}>Intermediate</option>
            <option value="Strong" ${c.proficiency === 'Strong' ? 'selected' : ''}>Strong</option>
          </select>
        </label>
        <label><input type="checkbox" data-cand-keep="${idx}" ${c.confirmed !== false ? 'checked' : ''}> Confirm this skill</label>
      </div>
    </div>`).join('');
  $('#confirmSkillsBtn').hidden = false;
}

function toggleDiscoverMic() {
  const R = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!R) {
    $('#micStatusNote').textContent = 'Voice recognition is not supported in this browser. Please type your answer below.';
    toast('Voice input is not supported in this browser.');
    return;
  }
  if (activeRecognition) {
    activeRecognition.stop();
    return;
  }
  const recognition = new R();
  recognition.lang = speechLang(lang);
  recognition.interimResults = true;
  activeRecognition = recognition;
  $('#discoverMicBtn').classList.add('listening');
  $('#micBtnLabel').textContent = t(lang, 'micStop');

  recognition.onresult = e => {
    const transcript = [...e.results].map(r => r[0].transcript).join(' ');
    $('#discoverText').value = transcript;
  };
  recognition.onerror = err => {
    $('#micStatusNote').textContent = err.error === 'not-allowed'
      ? 'Microphone permission was denied. You can type your response below instead.'
      : 'Could not capture audio cleanly. Please try again or type below.';
  };
  recognition.onend = () => {
    activeRecognition = null;
    $('#discoverMicBtn').classList.remove('listening');
    $('#micBtnLabel').textContent = t(lang, 'micStart');
  };
  recognition.start();
}

async function analyzeDiscoveredSkills() {
  const text = $('#discoverText').value.trim();
  const answers = {
    frequency: $('#fuFrequency').value,
    experience: $('#fuExperience').value
  };
  if (!text) { toast('Please speak or type a short description first.'); return; }
  try {
    const r = await api('/api/skills/discover', { method: 'POST', body: JSON.stringify({ text, answers, language: lang }) });
    if (r.demoNotice) $('#skillDemoNotice').innerHTML = `<strong>Demo Mode:</strong> ${esc(r.demoNotice)}`;
    discoveredCandidates = r.candidates.map(c => ({ ...c, confirmed: true }));
    renderCandidates();
    const fu = $('#followUpQuestionsBox');
    if (r.followUpQuestions && r.followUpQuestions.length) {
      fu.hidden = false;
      fu.innerHTML = `<strong>Follow-up questions to refine your skills:</strong><ul>${r.followUpQuestions.map(q => `<li>${esc(q.prompt)}</li>`).join('')}</ul>`;
    } else {
      fu.hidden = true;
    }
  } catch (err) { toast(errorText(err)); }
}

async function confirmAndSaveSkills() {
  const kept = discoveredCandidates.filter(c => c.confirmed !== false);
  if (!kept.length) { toast('Confirm at least one skill or add more details.'); return; }
  try {
    await api('/api/skills/confirm', { method: 'POST', body: JSON.stringify({ studentId: state.profile.id, confirmedSkills: kept }) });
    await refresh();
    toast('Confirmed skills saved! Career recommendations updated.');
    showView('careers');
  } catch (err) { toast(errorText(err)); }
}

// === ONBOARDING ===
function fillOnboardingForm() {
  const f = $('#onboardingForm');
  const p = state.profile || {};
  for (const [k, v] of Object.entries(p)) {
    const el = f.elements[k];
    if (el) el.value = v ?? '';
  }
  if (p.consent) {
    $('#obConsentData').checked = !!p.consent.dataSharing;
    $('#obConsentGuardian').checked = !!p.consent.guardianConsent;
  }
  renderOnboardingStep();
}

function renderOnboardingStep() {
  $('#obStepNum').textContent = obStep;
  $('#obProgressFill').style.width = `${obStep * 25}%`;
  $$('.ob-step').forEach(s => { s.hidden = Number(s.dataset.step) !== obStep; });
  $('#obPrevBtn').hidden = obStep === 1;
  $('#obNextBtn').hidden = obStep === 4;
  $('#obFinishBtn').hidden = obStep !== 4;
}

function collectOnboardingPayload(complete) {
  const f = $('#onboardingForm');
  const payload = { onboardingStep: obStep, onboardingComplete: !!complete };
  for (const k of ['name', 'dob', 'gender', 'state', 'district', 'village', 'language', 'educationLevel', 'school', 'incomeRange', 'category']) {
    if (f.elements[k] && f.elements[k].value !== '') payload[k] = f.elements[k].value;
  }
  for (const k of ['age', 'classLevel', 'annualIncome', 'marks']) {
    if (f.elements[k] && f.elements[k].value !== '') payload[k] = Number(f.elements[k].value);
  }
  if (obStep === 4 || complete) {
    payload.consent = {
      dataSharing: $('#obConsentData').checked,
      guardianConsent: $('#obConsentGuardian').checked
    };
  }
  return payload;
}

async function saveOnboarding(complete) {
  if (complete && !$('#obConsentData').checked) {
    toast('Please confirm consent to save your profile.');
    return;
  }
  try {
    await api(`/api/profile?student=${encodeURIComponent(state.profile.id)}`, {
      method: 'POST',
      body: JSON.stringify(collectOnboardingPayload(complete))
    });
    await refresh();
    toast(complete ? 'Onboarding complete! Now let us discover your skills.' : 'Progress saved. You can continue anytime.');
    showView(complete ? 'discover' : 'home');
  } catch (err) { toast(errorText(err)); }
}

// === PROFILE, CLAIMS, VERIFY, FACILITATOR ===
function fillProfileForm() {
  const f = $('#profileForm'), p = state.profile;
  for (const [k, v] of Object.entries(p)) {
    const el = f.elements[k];
    if (el) el.value = Array.isArray(v) ? v.join(', ') : (v ?? '');
  }
}

async function refresh() {
  state = await api(`/api/bootstrap${studentId ? `?student=${encodeURIComponent(studentId)}` : ''}`);
  if(state.profile){studentId=state.profile.id;try{localStorage.setItem('dhaari.student',studentId);}catch{/* ignore */}}
  if(state.user?.orgAdmin&&['employer','ngo','school'].includes(state.user.role))try{state.billing=await api('/api/billing');}catch{state.billing=null;}
  if(adminCan('finance'))try{state.revenue=await api('/api/admin/revenue');}catch{state.revenue=null;}
  if(['student','faculty','admin'].includes(state.user?.role))try{state.mentorships=(await api('/api/mentorships')).mentorships;}catch{state.mentorships=[];}
  render();
}

async function switchStudent(id) {
  studentId = id;
  try { await refresh(); showView('profile'); toast(`Now viewing ${state.profile.name}'s permitted profile.`); }
  catch (e) { toast(errorText(e)); }
}

function openModal(html) { $('#modalContent').innerHTML = html; $('#modalBackdrop').hidden = false; }
function closeModal() { $('#modalBackdrop').hidden = true; }

function claimModal(id) {
  const o = state.opportunities.find(x => x.id === id);
  if (!o) return;
  openModal(`<div class="eyebrow">DETERMINISTIC ELIGIBILITY CHECK</div><h2>${esc(o.title)}</h2><p>Your profile meets the sample criteria for this opportunity. Starting creates a single-use entitlement sealed on the ledger.</p><div class="modal-callout"><b>${money(o.amount)} potential support</b><br>Rules checked: ${esc(o.checked.join(', '))}.</div><div class="modal-actions"><button class="outline-button" id="cancelModal">Not now</button><button class="primary-small" id="confirmClaim">Create my entitlement →</button></div>`);
  $('#confirmClaim').onclick = () => createClaim(id);
}

async function createClaim(id) {
  const btn = $('#confirmClaim'); btn.disabled = true; btn.textContent = 'Creating secure record…';
  try {
    const r = await api('/api/claims', { method: 'POST', body: JSON.stringify({ studentId, opportunityId: id }) });
    await refresh();
    openModal(`<div class="eyebrow">YOUR NEXT STEP IS RECORDED</div><h2>Nice work, ${esc(state.profile.name.split(' ')[0])}.</h2><p>Funds are released only after two different organisations confirm your first milestone.</p><div class="modal-callout"><b>${esc(r.claim.opportunity)}</b><br>${money(r.claim.amount)} · single-use entitlement<br><span class="claim-id">${esc(r.claim.id)}</span></div><div class="modal-actions"><button class="outline-button" id="goLedger">See milestones</button><button class="primary-small" id="doneModal">Done</button></div>`);
    $('#goLedger').onclick = () => { closeModal(); showView('ledger'); };
  } catch (e) { closeModal(); toast(errorText(e)); }
}

async function attest(claimId, orgId) {
  try {
    const r = await api('/api/milestone', { method: 'POST', body: JSON.stringify({ claimId, orgId }) });
    await refresh();
    toast(r.claim.attestations.length >= 2 ? 'Second confirmation recorded. Release approved.' : `${orgName(orgId)} confirmed. One more organisation needed.`);
  } catch (e) { toast(errorText(e)); }
}

async function verify(id) {
  const result = $('#verifyResult');
  result.className = 'verify-result'; result.textContent = 'Checking the proof…';
  try {
    const r = await api('/api/verify', { method: 'POST', body: JSON.stringify({ token: id }) });
    const checks = r.checks ? `<ul class="verify-checks">${r.checks.map(c => `<li>${c.ok ? '✓' : '×'} ${esc(c.label)}</li>`).join('')}</ul>` : '';
    if (r.valid && r.credential) {
      const c = r.credential;
      result.className = 'verify-result valid';
      result.innerHTML = `✓ Verified ${esc(c.kind.toLowerCase())} · ${esc(c.holder)} · ${esc(c.title)}${c.amount ? ' · ' + money(c.amount) : ''}${c.issuer ? ' · issued by ' + esc(c.issuer) : ''}${checks}`;
    } else {
      result.className = 'verify-result invalid';
      result.innerHTML = `× ${esc(r.message)}${checks}`;
    }
  } catch (e) { result.className = 'verify-result invalid'; result.textContent = errorText(e); }
}

function addStudentModal() {
  openModal(`<div class="eyebrow">FACILITATOR MODE</div><h2>Add a student profile</h2><p>Record guardian consent before adding a student.</p><label class="eyebrow">STUDENT NAME</label><input class="modal-input" id="nsName" placeholder="Preferred name"><label class="eyebrow">AGE</label><input class="modal-input" id="nsAge" type="number" min="10" max="35" value="15"><label class="eyebrow">GENDER</label><select class="modal-input" id="nsGender"><option>Female</option><option>Male</option><option>Prefer not to say</option></select><label class="eyebrow">DISTRICT</label><input class="modal-input" id="nsDistrict" value="${esc(state.profile.district || 'Guntur')}"><label class="eyebrow">CLASS COMPLETED</label><input class="modal-input" id="nsClass" type="number" min="1" max="16" value="9"><div id="nsErrors"></div><div class="modal-actions"><button class="outline-button" id="cancelModal">Cancel</button><button class="primary-small" id="saveStudent">Add student</button></div>`);
  $('#saveStudent').onclick = async () => {
    const payload = { name: $('#nsName').value, age: Number($('#nsAge').value), gender: $('#nsGender').value, district: $('#nsDistrict').value, classLevel: Number($('#nsClass').value) };
    try {
      const r = await api('/api/students', { method: 'POST', body: JSON.stringify(payload) });
      closeModal(); await refresh(); toast(`${r.student.name} added as ${r.student.id}.`);
    } catch (e) { $('#nsErrors').innerHTML = `<ul class="field-errors">${(e.details.length ? e.details.map(d => d.issue) : [e.message]).map(m => `<li>${esc(m)}</li>`).join('')}</ul>`; }
  };
}

// === EVENT WIRING ===
populateLanguageSelects();
applyLanguage(lang);
updateAuthFormUI();

$('#detectLocationBtn').onclick = detectLocationLanguage;
$('#getStartedBtn').onclick=()=>openAuthScreen('sign-in');
$('#changeLanguageBtn').onclick=()=>openAuthScreen('language');
$('#adminLoginBtn').onclick=()=>openAuthScreen('admin-login');
$('#adminLoginBackBtn').onclick=()=>openAuthScreen('sign-in');
$('#authRole').onchange=updateAuthFormUI;
$('#togglePasswordBtn').onclick=()=>{const p=$('#authPassword');const show=p.type==='password';p.type=show?'text':'password';$('#togglePasswordBtn').textContent=show?'Hide password':'Show password';$('#togglePasswordBtn').setAttribute('aria-pressed',String(show));};
$('#mentorshipRequestForm').addEventListener('submit',async e=>{e.preventDefault();const f=e.currentTarget;try{await api('/api/mentorships/request',{method:'POST',body:JSON.stringify({studentId:f.elements.studentId.value.trim(),notes:f.elements.notes.value.trim()})});await refresh();renderMentorships();toast('Mentorship request sent.');f.reset();}catch(err){toast(errorText(err));}});
$('#verificationSubmitForm').addEventListener('submit',submitVerificationForm);
$('#orgApiRequestForm').addEventListener('submit',async e=>{e.preventDefault();const f=e.currentTarget;const submit=f.querySelector('button[type="submit"]');submit.disabled=true;try{const scopes=[...f.querySelectorAll('[name="scopes"]:checked')].map(x=>x.value);await api('/api/org-api/integration-requests',{method:'POST',body:JSON.stringify({purpose:f.elements.purpose.value,expectedUsage:f.elements.expectedUsage.value,systems:f.elements.systems.value,additionalInfo:f.elements.additionalInfo.value,scopes})});f.reset();await renderWorkspace();toast('API integration request submitted for administrator review.');}catch(err){toast(errorText(err));}finally{submit.disabled=false;}});
$('#refreshOrgApiBtn').onclick=async()=>{await renderWorkspace();toast('API request status refreshed.');};
$('#orgApiForm').addEventListener('submit',async e=>{e.preventDefault();const f=e.currentTarget;try{const r=await api('/api/org-api/clients',{method:'POST',body:JSON.stringify({name:f.elements.name.value,approvalRequestId:f.elements.approvalRequestId.value})});$('#orgApiKeyResult').hidden=false;$('#orgApiKeyResult').textContent=`Copy this secret now; it is shown only once and cannot be recovered: ${r.apiKey}`;await renderWorkspace();}catch(err){toast(errorText(err));}});
$('#adminCreateForm').addEventListener('submit',async e=>{e.preventDefault();const f=e.currentTarget;try{await api('/api/admin/admins',{method:'POST',body:JSON.stringify({name:f.elements.name.value,email:f.elements.email.value,password:f.elements.password.value,permissions:[...f.querySelectorAll('input[name=perm]:checked')].map(x=>x.value)})});f.reset();await loadAdminWorkspace();toast('Administrator account created. Share the temporary password through an approved secure channel.');}catch(err){toast(errorText(err));}});
$('#adminSettingsForm').addEventListener('submit',async e=>{e.preventDefault();const el=e.currentTarget.elements;try{for(const [key,value] of [['document_retention_days',el.documentRetentionDays.value],['finance_approval_threshold_inr',el.financeApprovalThresholdInr.value],['verification_sla_hours',el.verificationSlaHours.value]])await api('/api/admin/settings',{method:'POST',body:JSON.stringify({key,value:Number(value)})});toast('Platform settings saved.');await loadAdminWorkspace();}catch(err){toast(errorText(err));}});
$('#adminAuditFilterForm').addEventListener('submit',async e=>{e.preventDefault();try{await loadAdminAudit(false);}catch(err){toast(errorText(err));}});
$('#adminAuditMoreBtn').addEventListener('click',async()=>{try{await loadAdminAudit(true);}catch(err){toast(errorText(err));}});
$('#adminAuditReviewForm').addEventListener('submit',async e=>{e.preventDefault();try{await api('/api/admin/audit-reviews',{method:'POST',body:JSON.stringify({notes:e.currentTarget.elements.notes.value||'Reviewed'})});e.currentTarget.reset();await loadAdminAudit(false);toast('Audit review recorded.');}catch(err){toast(errorText(err));}});
$('#developerKeyForm').addEventListener('submit',async e=>{e.preventDefault();const f=e.currentTarget;try{const r=await api('/api/admin/developer-keys',{method:'POST',body:JSON.stringify({name:f.elements.name.value})});$('#developerKeyResult').hidden=false;$('#developerKeyResult').textContent=`Copy this platform-owner developer secret now; it is shown once: ${r.secret}`;f.reset();await loadAdminWorkspace();}catch(err){toast(errorText(err));}});
$('#reloadAdminBtn').onclick=loadAdminWorkspace;
$('#reloadLearningBtn').onclick=renderLearningLibrary;
$('#videoUploadForm').addEventListener('submit',async e=>{e.preventDefault();const f=e.currentTarget,file=f.elements.video.files[0];if(!file){toast('Choose a video file first.');return;}if(file.size>50*1024*1024){toast('Video exceeds the 50 MB limit.');return;}const base64=await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result).split(',')[1]);reader.onerror=reject;reader.readAsDataURL(file);});try{await api('/api/videos/upload',{method:'POST',body:JSON.stringify({title:f.elements.title.value,subject:f.elements.subject.value,topic:f.elements.topic.value,language:f.elements.language.value,educationLevel:f.elements.educationLevel.value,description:f.elements.description.value,mimeType:file.type,base64Data:base64})});toast('Video uploaded for moderation.');f.reset();await refresh();renderWorkspace();}catch(err){toast(errorText(err));}});
$('#langGrid').addEventListener('click', e => {
  const b = e.target.closest('[data-lang]');
  if (b) applyLanguage(b.dataset.lang);
});
$('#languageSelect').onchange = e => applyLanguage(e.target.value);

$$('.auth-tab').forEach(b => b.addEventListener('click', () => {
  authMode = b.dataset.authTab;
  pendingVerification = false;
  otpMode = false;
  $('#demoCodeDisplay').hidden = true;
  updateAuthFormUI();
  history.pushState(null,'',`#${authMode==='register'?'sign-up':authMode==='recover'?'recover':'sign-in'}`);
}));
$$('.channel-btn').forEach(b => b.addEventListener('click', () => {
  authChannel = b.dataset.channel;
  updateAuthFormUI();
}));
$('#authOtpLoginBtn').onclick = () => { otpMode = !otpMode; pendingVerification = false; updateAuthFormUI(); };
$('#authForm').addEventListener('submit', handleAuthSubmit);
$('#resendCodeBtn').onclick = async () => {
  try {
    const r = await api('/api/auth/resend', { method: 'POST', body: JSON.stringify({ identifier: $('#authIdentifier').value.trim() }) });
    if (r.demoCode) { $('#demoCodeDisplay').hidden = false; $('#demoCodeDisplay').textContent = `DEMO CODE: ${r.demoCode}`; }
    toast(r.demoCode ? 'Demo verification code generated; no email or SMS was sent.' : 'Verification code sent by the configured provider.');
  } catch (err) { toast(errorText(err)); }
};
$('#demoStudentBtn').onclick = () => quickDemoSignIn('9876543210', 'Student@1234');
$('#demoTeacherBtn').onclick = () => quickDemoSignIn('9876500001', 'Teacher@1234');
$('#logoutBtn').onclick = logout;
document.querySelector('.brand').addEventListener('click',e=>{e.preventDefault();showView(state.user?.role==='student'?'home':state.user?.role==='admin'?'admin':['faculty','school'].includes(state.user?.role)?'facilitator':'workspace','push');});
window.addEventListener('hashchange',()=>{const target=location.hash.slice(1);if(authToken){const authRoutes=['sign-in','sign-up','recover','language','admin-login'];if(authRoutes.includes(target)){const cur=document.querySelector('.view.active')?.id.replace('view-','')||'home';history.replaceState(null,'',`#${cur}`);return;}if(target)showView(target,'none');return;}if(['sign-in','sign-up','recover','language','admin-login'].includes(target))openAuthScreen(target,'none');else if(target)openAuthScreen('sign-in','none');});

$$('.nav-item').forEach(b => b.addEventListener('click', () => showView(b.dataset.view,'push')));
document.addEventListener('click', async e => {
  if (e.target.id === 'doneModal' || e.target.id === 'cancelModal') return closeModal();
  const viewBtn = e.target.closest('[data-view]');
  if (viewBtn && !viewBtn.classList.contains('nav-item')) return showView(viewBtn.dataset.view,'push');
  const claim = e.target.closest('[data-claim]');
  if (claim) return claimModal(claim.dataset.claim);
  const att = e.target.closest('[data-attest]');
  if (att) { att.disabled = true; return attest(att.dataset.attest, att.dataset.org); }
  const stu = e.target.closest('[data-student]');
  if (stu) { if(state.user?.role==='admin'||state.user?.role==='faculty')return switchStudent(stu.dataset.student); toast('Student profiles are available only to authorised faculty and administrators.'); return; }
  const promptChip = e.target.closest('[data-prompt]');
  if (promptChip) {
    const ta = $('#discoverText');
    ta.value = ta.value ? `${ta.value}. ${promptChip.dataset.prompt}` : promptChip.dataset.prompt;
    return;
  }
  const saveCareerBtn = e.target.closest('[data-save-career]');
  if (saveCareerBtn) {
    api('/api/careers/save', { method: 'POST', body: JSON.stringify({ studentId: state.profile.id, careerCode: saveCareerBtn.dataset.saveCareer }) })
      .then(() => refresh()).catch(err => toast(errorText(err)));
    return;
  }
  const roadmapBtn = e.target.closest('[data-roadmap]');
  if (roadmapBtn) return renderLearningRoadmap(roadmapBtn.dataset.roadmap);
  const subscribeBtn=e.target.closest('[data-subscribe]');
  if(subscribeBtn){try{const result=await api('/api/billing/subscribe',{method:'POST',body:JSON.stringify({planId:subscribeBtn.dataset.subscribe})});toast(result.message);await refresh();showView('billing');}catch(error){toast(error.message||'Unable to start subscription');}return;}
  const mentorRespond=e.target.closest('[data-mentor-respond]');
  if(mentorRespond){const guardian=document.querySelector(`[data-guardian="${mentorRespond.dataset.mentorRespond}"]`)?.checked||false;try{await api('/api/mentorships/respond',{method:'POST',body:JSON.stringify({mentorshipId:mentorRespond.dataset.mentorRespond,accept:mentorRespond.dataset.accept==='true',guardianConsent:guardian})});await refresh();renderMentorships();toast('Mentorship response saved.');}catch(err){toast(errorText(err));}return;}
  const mentorRevoke=e.target.closest('[data-mentor-revoke]');
  if(mentorRevoke){try{await api('/api/mentorships/revoke',{method:'POST',body:JSON.stringify({mentorshipId:mentorRevoke.dataset.mentorRevoke})});await refresh();renderMentorships();toast('Mentorship ended.');}catch(err){toast(errorText(err));}return;}
  const revokeApi=e.target.closest('[data-revoke-api]');
  if(revokeApi){try{await api('/api/org-api/revoke',{method:'POST',body:JSON.stringify({clientId:revokeApi.dataset.revokeApi})});await renderWorkspace();toast('API credential revoked.');}catch(err){toast(errorText(err));}return;}
  const verifyDecision=e.target.closest('[data-verification-decision]');
  if(verifyDecision){const id=verifyDecision.dataset.verificationDecision,reason=document.querySelector(`[data-review-reason="${id}"]`)?.value.trim()||'';if(!reason){toast('Enter a review note for the audit record.');return;}try{await api('/api/admin/verifications/decide',{method:'POST',body:JSON.stringify({requestId:id,status:verifyDecision.dataset.status,reason,degreeVerified:true,affiliationVerified:true})});await loadAdminWorkspace();toast('Verification decision recorded.');}catch(err){toast(errorText(err));}return;}
  const apiDecision=e.target.closest('[data-api-decision]');if(apiDecision){const id=apiDecision.dataset.apiDecision,reason=document.querySelector(`[data-api-reason="${id}"]`)?.value.trim()||'',scopes=[...document.querySelectorAll(`[data-api-request="${id}"]:checked`)].map(x=>x.dataset.apiScope),rate=Number(document.querySelector(`[data-api-rate="${id}"]`)?.value||60),usageRestrictions=document.querySelector(`[data-api-restrictions="${id}"]`)?.value.trim()||'';if(!reason){toast('Enter a decision note.');return;}try{await api('/api/admin/api-integration-requests/decide',{method:'POST',body:JSON.stringify({requestId:id,status:apiDecision.dataset.status,reason,scopes,rateLimitPerMin:rate,usageRestrictions})});await loadAdminWorkspace();toast('API integration decision recorded and shown to the organisation.');}catch(err){toast(errorText(err));}return;}
  const revokeAdminApi=e.target.closest('[data-admin-revoke-api]');if(revokeAdminApi){try{await api('/api/admin/api-clients/revoke',{method:'POST',body:JSON.stringify({clientId:revokeAdminApi.dataset.adminRevokeApi})});await loadAdminWorkspace();toast('Organisation API key revoked.');}catch(err){toast(errorText(err));}return;}
  const savePerms=e.target.closest('[data-admin-save-perms]');if(savePerms){const userId=savePerms.dataset.adminSavePerms;const permissions=[...document.querySelectorAll(`input[data-perm-for="${CSS.escape(userId)}"]:checked`)].map(x=>x.value);try{await api('/api/admin/admins/permissions',{method:'POST',body:JSON.stringify({userId,permissions,reinstate:savePerms.dataset.reinstate==='true'})});await loadAdminWorkspace();toast(savePerms.dataset.reinstate==='true'?'Administrator reinstated.':'Administrator permissions updated.');}catch(err){toast(errorText(err));}return;}
  const decideApproval=e.target.closest('[data-approval-decide]');if(decideApproval){const id=decideApproval.dataset.approvalDecide,reason=(document.querySelector(`[data-approval-reason="${CSS.escape(id)}"]`)?.value||'').trim();try{await api('/api/admin/approvals/decide',{method:'POST',body:JSON.stringify({approvalId:id,status:decideApproval.dataset.status,reason})});await loadAdminWorkspace();toast(`Request ${decideApproval.dataset.status.toLowerCase()}.`);}catch(err){toast(errorText(err));}return;}
  const cancelApprovalBtn=e.target.closest('[data-approval-cancel]');if(cancelApprovalBtn){try{await api('/api/admin/approvals/cancel',{method:'POST',body:JSON.stringify({approvalId:cancelApprovalBtn.dataset.approvalCancel})});await loadAdminWorkspace();toast('Approval request cancelled.');}catch(err){toast(errorText(err));}return;}
  const revokeAdmin=e.target.closest('[data-admin-revoke]');if(revokeAdmin){if(!confirm('Revoke this administrator? Their active sessions end immediately and their pending finance requests are cancelled.'))return;try{await api('/api/admin/admins/revoke',{method:'POST',body:JSON.stringify({userId:revokeAdmin.dataset.adminRevoke})});await loadAdminWorkspace();toast('Administrator access revoked.');}catch(err){toast(errorText(err));}return;}
  const revokeDev=e.target.closest('[data-developer-revoke]');if(revokeDev){try{await api('/api/admin/developer-keys/revoke',{method:'POST',body:JSON.stringify({keyId:revokeDev.dataset.developerRevoke})});await loadAdminWorkspace();toast('Developer credential revoked.');}catch(err){toast(errorText(err));}return;}
  const downloadDoc=e.target.closest('[data-doc-download]');if(downloadDoc){const accessReason=(prompt('Why are you opening this document? (recorded in the audit log, 10–300 characters)')||'').trim();if(!accessReason)return;if(accessReason.length<10){toast('Give a reason of at least 10 characters.');return;}try{const response=await fetch(apiUrl(`/api/admin/verification-documents/${encodeURIComponent(downloadDoc.dataset.docDownload)}`),{headers:{Authorization:`Bearer ${authToken}`,'X-Access-Reason':accessReason}});if(!response.ok)throw new Error(response.status===422?'A valid access reason is required.':'Document is not available or you are not authorised.');const blob=await response.blob(),a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download=`verification-${downloadDoc.dataset.docDownload}`;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000);}catch(err){toast(errorText(err));}return;}
  const deleteMyDocs=e.target.closest('[data-delete-my-documents]');if(deleteMyDocs){if(!confirm('Delete your uploaded verification document files now? Your verification may return to review, and organisation API keys will be revoked.'))return;try{const result=await api('/api/verification/documents/delete-own',{method:'POST',body:'{}'});await refresh();showView('verification');toast(`${result.deleted} document file(s) deleted. Verification history was retained.`);}catch(err){toast(errorText(err));}return;}
  const moderate=e.target.closest('[data-moderate-video]');if(moderate){try{await api('/api/videos/moderate',{method:'POST',body:JSON.stringify({videoId:moderate.dataset.moderateVideo,status:moderate.dataset.videoStatus})});await refresh();loadAdminWorkspace();toast('Video moderation decision recorded.');}catch(err){toast(errorText(err));}return;}
  const reportVideo=e.target.closest('[data-report-video]');if(reportVideo){try{await api('/api/videos/report',{method:'POST',body:JSON.stringify({videoId:reportVideo.dataset.reportVideo,reason:'Student reported from learning library'})});await renderLearningLibrary();toast('Report sent to moderators.');}catch(err){toast(errorText(err));}return;}
  const trackBtn = e.target.closest('[data-track-opp]');
  if (trackBtn) {
    api('/api/applications', { method: 'POST', body: JSON.stringify({ studentId: state.profile.id, opportunityId: trackBtn.dataset.trackOpp, status: 'Saved' }) })
      .then(() => refresh().then(() => toast('Saved to Application Tracker.'))).catch(err => toast(errorText(err)));
  }
});

document.addEventListener('change', e => {
  if (e.target.matches('[data-cand-prof]')) {
    discoveredCandidates[Number(e.target.dataset.candProf)].proficiency = e.target.value;
  }
  if (e.target.matches('[data-cand-keep]')) {
    discoveredCandidates[Number(e.target.dataset.candKeep)].confirmed = e.target.checked;
  }
  if (e.target.matches('[data-stage-career]')) {
    api('/api/learning/progress', {
      method: 'POST',
      body: JSON.stringify({ studentId: state.profile.id, careerCode: e.target.dataset.stageCareer, stageIndex: Number(e.target.dataset.stageIdx), completed: e.target.checked })
    }).then(() => refresh()).catch(err => toast(errorText(err)));
  }
  if (e.target.matches('[data-app-status], [data-app-notes], [data-app-doc]')) {
    const oppId = e.target.dataset.appStatus || e.target.dataset.appNotes || e.target.dataset.appDoc;
    const statusEl = document.querySelector(`[data-app-status="${oppId}"]`);
    const notesEl = document.querySelector(`[data-app-notes="${oppId}"]`);
    const docsChecked = [...document.querySelectorAll(`[data-app-doc="${oppId}"]:checked`)].map(x => x.value);
    api('/api/applications', {
      method: 'POST',
      body: JSON.stringify({ studentId: state.profile.id, opportunityId: oppId, status: statusEl.value, notes: notesEl.value, documentsChecked: docsChecked })
    }).then(() => refresh().then(() => toast('Application tracker updated.'))).catch(err => { toast(errorText(err)); refresh(); });
  }
});

$('#discoverMicBtn').onclick = toggleDiscoverMic;
$('#analyzeSkillsBtn').onclick = analyzeDiscoveredSkills;
$('#confirmSkillsBtn').onclick = confirmAndSaveSkills;

$('#obNextBtn').onclick = () => { if (obStep < 4) { obStep++; renderOnboardingStep(); } };
$('#obPrevBtn').onclick = () => { if (obStep > 1) { obStep--; renderOnboardingStep(); } };
$('#obSaveLaterBtn').onclick = () => saveOnboarding(false);
$('#onboardingForm').addEventListener('submit', e => { e.preventDefault(); saveOnboarding(true); });

$('#menuToggle').onclick = () => $('#sidebar').classList.toggle('open');
$('#modalClose').onclick = closeModal;
$('#modalBackdrop').addEventListener('click', e => { if (e.target.id === 'modalBackdrop') closeModal(); });
$('#filterTabs').addEventListener('click', e => {
  const b = e.target.closest('[data-filter]'); if (!b) return;
  currentFilter = b.dataset.filter;
  $$('.filter-tab').forEach(x => x.classList.toggle('selected', x === b));
  renderOpps();
});
$('#sortSelect').onchange = renderOpps;

$('#profileForm').addEventListener('submit', async e => {
  e.preventDefault();
  if (!$('#consentCheck').checked) { toast('Please confirm consent to save your profile.'); return; }
  const f = e.currentTarget, values = { consent: { dataSharing: true, guardianConsent: $('#obConsentGuardian').checked } };
  for (const k of ['name', 'age', 'gender', 'state', 'district', 'village', 'school', 'classLevel', 'annualIncome', 'category', 'marks', 'skills', 'interests']) {
    const el = f.elements[k]; if (!el) continue;
    let val = el.value;
    if (['age', 'classLevel', 'annualIncome', 'marks'].includes(k)) { if (val === '') continue; val = Number(val); }
    if (['skills', 'interests'].includes(k)) val = val.split(',').map(x => x.trim()).filter(Boolean);
    values[k] = val;
  }
  try {
    await api(`/api/profile?student=${encodeURIComponent(state.profile.id)}`, { method: 'POST', body: JSON.stringify(values) });
    await refresh(); showView('home'); toast('Profile saved. Consent recorded.');
  } catch (err) { toast(errorText(err)); }
});

$('#verifyForm').addEventListener('submit', e => { e.preventDefault(); verify($('#verifyInput').value); });
$('#sampleVerify').onclick = () => { $('#verifyInput').value = 'CRED-AP-0001'; verify('CRED-AP-0001'); };
$('#studentSearch').oninput = e => renderStudents(e.target.value);
$('#addStudent').onclick = () => {if(state.profile)addStudentModal();else toast('Complete a student profile first to add students.');};
$('#downloadRoster').onclick = () => {
  const csv = ['ID,Name,District,Class,Priority,Status', ...state.students.map(s => `"${s.id}","${s.name}","${s.district}",${s.classLevel},${s.priorityScore},"${s.status}"`)].join('\n');
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' })); a.download = 'dhaari-roster.csv'; a.click();
};
$('#deadlineAction').onclick = () => $('#studentSearch').focus();
$('#privacyInfoBtn').onclick = () => openModal('<div class="eyebrow">PRIVACY BY DESIGN</div><h2>Your data stays yours</h2><p>Personal details (name, income, marks, category) stay in the off-chain store. Only pseudonymous IDs, SHA-256 hashes, and consent events are recorded on the trust ledger.</p><div class="modal-actions"><button class="primary-small" id="doneModal">Got it</button></div>');

// Auto-resume session if token exists
(async function init() {
  try {
    await api('/api/health');
  } catch {
    backendUnavailable = true;
    $('#authDemoText').textContent = backendUnavailableMessage;
  }
  if (authToken) {
    try {
      const me = await api('/api/auth/me');
      await completeSignIn(authToken, me.user);
      return;
    } catch {
      authToken = '';
      try { localStorage.removeItem('dhaari.token');sessionStorage.removeItem('dhaari.admin-token'); } catch { /* ignore */ }
    }
  }
  const route=location.hash.slice(1);openAuthScreen(['sign-in','sign-up','recover','language','admin-login'].includes(route)?route:'language','replace');
})();

// === SKILLS LIBRARY ===
const skillsLib = { all: [], cat: 'All', q: '', loaded: false };
async function loadSkillsLibrary() {
  if (!skillsLib.loaded) {
    try { const r = await api('/api/skills/catalog'); skillsLib.all = r.skills; skillsLib.loaded = true; }
    catch (err) { toast(errorText(err)); return; }
  }
  renderSkillsLibrary();
}
function renderSkillsLibrary() {
  const mine = new Set([...(state.profile?.skills || []), ...(state.profile?.confirmedSkills || []).map(s => s.label)].map(x => String(x).toLowerCase()));
  const cats = ['All', ...new Set(skillsLib.all.map(s => s.category))];
  $('#skillsTotal').textContent = skillsLib.all.length;
  $('#skillsCats').innerHTML = cats.map(c => `<button class="filter-tab ${c === skillsLib.cat ? 'selected' : ''}" data-skill-cat="${esc(c)}">${esc(c)}</button>`).join('');
  const q = skillsLib.q.trim().toLowerCase();
  const list = skillsLib.all.filter(s => (skillsLib.cat === 'All' || s.category === skillsLib.cat) &&
    (!q || (s.label + ' ' + s.description + ' ' + s.category).toLowerCase().includes(q)));
  $('#skillsGrid').innerHTML = list.length ? list.map(s => `
    <article class="skill-card ${mine.has(s.label.toLowerCase()) ? 'owned' : ''}">
      <div class="skill-card-top"><span class="skill-cat">${esc(s.category)}</span>${mine.has(s.label.toLowerCase()) ? '<span class="skill-have">✓ You have this</span>' : ''}</div>
      <h3>${esc(s.label)}</h3>
      <p>${esc(s.description)}</p>
      <div class="skill-careers">${s.careers.length ? 'Used in: ' + s.careers.slice(0, 3).map(c => esc(c.title)).join(' · ') + (s.careers.length > 3 ? ` +${s.careers.length - 3} more` : '') : ''}</div>
    </article>`).join('') : '<div class="empty-state">No skills match your search.</div>';
}
document.addEventListener('click', e => {
  const c = e.target.closest('[data-skill-cat]');
  if (c) { skillsLib.cat = c.dataset.skillCat; renderSkillsLibrary(); }
});
document.addEventListener('input', e => {
  if (e.target.id === 'skillsSearch') { skillsLib.q = e.target.value; renderSkillsLibrary(); }
});
