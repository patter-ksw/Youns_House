// Authentication Module — Fully Compatible with Youns_PG (tr_users table)

import { getSupabase } from './supabaseClient.js';

const STORAGE_KEY = 'youns_tr_user';

let currentUser = null;
let authTab = 'login';
let isUsernameChecked = false;
let checkedUsername = '';
let isNicknameChecked = false;
let checkedNickname = '';
let onAuthChangeCallback = null;

export function getCurrentUser() {
    return currentUser;
}

export function initAuth(onChange) {
    onAuthChangeCallback = onChange;

    try {
        const saved = localStorage.getItem(STORAGE_KEY);
        if (saved) {
            currentUser = JSON.parse(saved);
        }
    } catch {
        currentUser = null;
    }

    bindAuthUI();
    updateAuthHeader();
    return currentUser;
}

export function openAuthModal(defaultTab = 'login') {
    switchTab(defaultTab);
    showAuthError('');
    document.getElementById('auth-modal')?.classList.add('open');
    document.getElementById('auth-username')?.focus();
}

export function closeAuthModal() {
    document.getElementById('auth-modal')?.classList.remove('open');
}

function showAuthError(msg) {
    const el = document.getElementById('auth-error-msg');
    if (!el) return;
    if (msg) {
        el.textContent = msg;
        el.style.display = 'block';
    } else {
        el.style.display = 'none';
    }
}

function updateAuthHeader() {
    const openBtn = document.getElementById('btn-open-auth');
    const pill = document.getElementById('user-pill');
    const nameEl = document.getElementById('user-display-name');

    if (currentUser) {
        if (openBtn) openBtn.style.display = 'none';
        if (pill) pill.style.display = 'flex';
        if (nameEl) nameEl.textContent = `${currentUser.nickname || currentUser.username}님`;
    } else {
        if (openBtn) openBtn.style.display = 'inline-flex';
        if (pill) pill.style.display = 'none';
    }
}

function resetUsernameCheck() {
    isUsernameChecked = false;
    checkedUsername = '';
    const btn = document.getElementById('btn-check-username');
    if (btn) btn.className = 'btn btn-check-pending';
}

function resetNicknameCheck() {
    isNicknameChecked = false;
    checkedNickname = '';
    const btn = document.getElementById('btn-check-nickname');
    if (btn) btn.className = 'btn btn-check-pending';
}

function switchTab(tab) {
    authTab = tab;
    showAuthError('');

    document.querySelectorAll('.auth-tab').forEach((el) => {
        el.classList.toggle('active', el.dataset.authTab === tab);
    });

    const nickGroup = document.getElementById('auth-nickname-group');
    const nickInput = document.getElementById('auth-nickname');
    const btnCheckUser = document.getElementById('btn-check-username');
    const btnCheckNick = document.getElementById('btn-check-nickname');
    const submitBtn = document.getElementById('btn-auth-submit');

    if (tab === 'signup') {
        nickGroup.style.display = 'block';
        nickInput.required = true;
        btnCheckUser.style.display = 'inline-flex';
        btnCheckNick.style.display = 'inline-flex';
        submitBtn.textContent = '회원가입';
        resetUsernameCheck();
        resetNicknameCheck();
    } else {
        nickGroup.style.display = 'none';
        nickInput.required = false;
        btnCheckUser.style.display = 'none';
        btnCheckNick.style.display = 'none';
        submitBtn.textContent = '로그인';
    }
}

async function checkUsernameDuplicate() {
    const supabase = getSupabase();
    if (!supabase) return;
    const username = document.getElementById('auth-username').value.trim();
    if (!username) {
        showAuthError('아이디를 입력해 주세요.');
        return;
    }

    showAuthError('');
    try {
        const { data: existing, error } = await supabase
            .from('tr_users')
            .select('id')
            .eq('username', username)
            .maybeSingle();

        if (error) throw error;

        if (existing) {
            showAuthError('이미 사용 중인 아이디입니다.');
            resetUsernameCheck();
        } else {
            isUsernameChecked = true;
            checkedUsername = username;
            const btn = document.getElementById('btn-check-username');
            btn.className = 'btn btn-check-done';
            btn.textContent = '확인완료';
        }
    } catch (err) {
        showAuthError('아이디 중복 확인 오류: ' + err.message);
    }
}

async function checkNicknameDuplicate() {
    const supabase = getSupabase();
    if (!supabase) return;
    const nickname = document.getElementById('auth-nickname').value.trim();
    if (!nickname) {
        showAuthError('닉네임을 입력해 주세요.');
        return;
    }

    showAuthError('');
    try {
        const { data: existing, error } = await supabase
            .from('tr_users')
            .select('id')
            .eq('nickname', nickname)
            .maybeSingle();

        if (error) throw error;

        if (existing) {
            showAuthError('이미 사용 중인 닉네임입니다.');
            resetNicknameCheck();
        } else {
            isNicknameChecked = true;
            checkedNickname = nickname;
            const btn = document.getElementById('btn-check-nickname');
            btn.className = 'btn btn-check-done';
            btn.textContent = '확인완료';
        }
    } catch (err) {
        showAuthError('닉네임 중복 확인 오류: ' + err.message);
    }
}

async function handleAuthSubmit(e) {
    e.preventDefault();
    const supabase = getSupabase();
    if (!supabase) {
        showAuthError('Supabase에 연결되지 않았습니다.');
        return;
    }

    const username = document.getElementById('auth-username').value.trim();
    const password = document.getElementById('auth-password').value.trim();
    showAuthError('');

    try {
        if (authTab === 'login') {
            const { data, error } = await supabase
                .from('tr_users')
                .select('*')
                .eq('username', username)
                .eq('password', password)
                .maybeSingle();

            if (error) throw error;
            if (!data) {
                showAuthError('아이디 또는 비밀번호가 일치하지 않습니다.');
                return;
            }
            currentUser = data;
        } else {
            if (!isUsernameChecked || checkedUsername !== username) {
                showAuthError('먼저 아이디 중복확인을 진행해 주세요.');
                return;
            }
            const nickname = document.getElementById('auth-nickname').value.trim();
            if (!isNicknameChecked || checkedNickname !== nickname) {
                showAuthError('먼저 닉네임 중복확인을 진행해 주세요.');
                return;
            }

            // Match Youns_PG insert shape (with fallback if `name` column does not exist)
            let { data, error } = await supabase
                .from('tr_users')
                .insert([{ username, password, nickname, name: nickname }])
                .select()
                .single();

            if (error && /column.*name/i.test(error.message || '')) {
                const retry = await supabase
                    .from('tr_users')
                    .insert([{ username, password, nickname }])
                    .select()
                    .single();
                data = retry.data;
                error = retry.error;
            }

            if (error) throw error;
            currentUser = data;
        }

        localStorage.setItem(STORAGE_KEY, JSON.stringify(currentUser));
        updateAuthHeader();
        closeAuthModal();
        document.getElementById('auth-form').reset();

        if (onAuthChangeCallback) {
            await onAuthChangeCallback(currentUser);
        }
    } catch (err) {
        showAuthError('인증 처리 오류: ' + err.message);
    }
}

function bindAuthUI() {
    document.getElementById('btn-open-auth')?.addEventListener('click', () => openAuthModal('login'));

    document.getElementById('btn-logout')?.addEventListener('click', async () => {
        currentUser = null;
        localStorage.removeItem(STORAGE_KEY);
        updateAuthHeader();
        if (onAuthChangeCallback) {
            await onAuthChangeCallback(null);
        }
    });

    document.querySelectorAll('.auth-tab').forEach((btn) => {
        btn.addEventListener('click', () => switchTab(btn.dataset.authTab));
    });

    document.getElementById('auth-username')?.addEventListener('input', () => {
        if (authTab === 'signup') {
            resetUsernameCheck();
            const btn = document.getElementById('btn-check-username');
            if (btn) btn.textContent = '중복확인';
        }
    });

    document.getElementById('auth-nickname')?.addEventListener('input', () => {
        if (authTab === 'signup') {
            resetNicknameCheck();
            const btn = document.getElementById('btn-check-nickname');
            if (btn) btn.textContent = '중복확인';
        }
    });

    document.getElementById('btn-check-username')?.addEventListener('click', checkUsernameDuplicate);
    document.getElementById('btn-check-nickname')?.addEventListener('click', checkNicknameDuplicate);
    document.getElementById('auth-form')?.addEventListener('submit', handleAuthSubmit);
}
