/**
 * 公司內部點餐工具核心邏輯
 * 注意：請將 YOUR_CLIENT_ID 與 YOUR_SPREADSHEET_ID 替換為您在 GCP 上取得的真實 ID
 */

const CLIENT_ID = '685485207765-kkme71iimhn45mfdjrplkf2ssjkvn3ti.apps.googleusercontent.com';
const SPREADSHEET_ID = '1NKiFEUm9ImuV6PgJJJNq9HxVjLdWYFSL646f96GPfcc';

// 全域狀態
let tokenClient;
let accessToken = null;
let currentUser = null; // { name, email, role }
let menuData = []; // [{ restaurant, name, price, category }]
let todayRestaurants = []; // ['餐廳A', '餐廳B']
let ordersData = []; // [{ time, email, restaurant, item, price, note }]

// DOM 元素
const els = {
  loadingOverlay: document.getElementById('loading-overlay'),
  toast: document.getElementById('toast'),
  loginSection: document.getElementById('login-section'),
  unauthSection: document.getElementById('unauthorized-section'),
  mainContent: document.getElementById('main-content'),
  userInfo: document.getElementById('user-info'),
  userName: document.getElementById('user-name'),
  userRole: document.getElementById('user-role'),
  btnLogout: document.getElementById('btn-logout'),
  btnGoogleLogin: document.getElementById('btn-google-login'),

  // Tab 導覽相關
  tabBtns: document.querySelectorAll('.tab-btn'),
  tabAdminBtn: document.getElementById('tab-btn-admin'),
  tabPanels: document.querySelectorAll('.tab-panel'),

  // 管理員功能
  restaurantCheckboxes: document.getElementById('restaurant-checkboxes'),
  btnSaveRestaurants: document.getElementById('btn-save-restaurants'),
  btnClearOrders: document.getElementById('btn-clear-orders'),

  menuContainer: document.getElementById('menu-container'),
  emptyMenuMessage: document.getElementById('empty-menu-message'),

  ordersTbody: document.getElementById('orders-tbody'),
  totalAmount: document.getElementById('total-amount'),
  btnCopyOrders: document.getElementById('btn-copy-orders'),
};

// ==============================
// 1. 初始化與認證流程
// ==============================

// 初始化 Google Identity Services
window.onload = function () {
  tokenClient = google.accounts.oauth2.initTokenClient({
    client_id: CLIENT_ID,
    // 需要存取試算表，以及取得使用者的 Email 與基本資訊
    scope: 'https://www.googleapis.com/auth/spreadsheets https://www.googleapis.com/auth/userinfo.email https://www.googleapis.com/auth/userinfo.profile openid',
    callback: (tokenResponse) => {
      if (tokenResponse && tokenResponse.access_token) {
        accessToken = tokenResponse.access_token;
        handleAuthSuccess();
      }
    },
  });

  // 綁定登入按鈕
  els.btnGoogleLogin.addEventListener('click', () => {
    tokenClient.requestAccessToken();
  });

  // 綁定登出按鈕
  els.btnLogout.addEventListener('click', logout);

  // 綁定管理員功能
  els.btnSaveRestaurants.addEventListener('click', saveTodayRestaurants);
  els.btnClearOrders.addEventListener('click', clearAllOrders);

  // 綁定複製功能
  els.btnCopyOrders.addEventListener('click', copyOrdersToClipboard);

  // 綁定 Tab 切換
  els.tabBtns.forEach(btn => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });
};

// Tab 切換函式
function switchTab(targetTab) {
  // 更新 Tab 按鈕狀態
  els.tabBtns.forEach(btn => {
    btn.classList.toggle('active', btn.dataset.tab === targetTab);
  });
  // 顯示對應面板，隱藏其他面板
  els.tabPanels.forEach(panel => {
    const isTarget = panel.id === `tab-${targetTab}`;
    panel.classList.toggle('hidden', !isTarget);
    panel.classList.toggle('active', isTarget);
  });
}

// 取得 Token 後的處理
async function handleAuthSuccess() {
  showLoading('驗證身分中...');
  try {
    // 1. 取得登入者的 Email
    const userInfoResp = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
      headers: { 'Authorization': `Bearer ${accessToken}` }
    });
    const userInfo = await userInfoResp.json();
    const loginEmail = userInfo.email;
    const loginName = userInfo.name;

    // 2. 檢查使用者權限
    const isAuthorized = await checkUserPermission(loginEmail, loginName);

    if (isAuthorized) {
      els.loginSection.classList.add('hidden');
      els.unauthSection.classList.add('hidden');
      els.mainContent.classList.remove('hidden');
      els.userInfo.classList.remove('hidden');

      els.userName.textContent = currentUser.name;
      els.userRole.textContent = currentUser.role;

      // 若為管理員則顯示管理員 Tab 按鈕
      if (currentUser.role === '管理員') {
        els.tabAdminBtn.classList.remove('hidden');
      } else {
        els.tabAdminBtn.classList.add('hidden');
      }

      showToast('登入成功！');
      await loadAppData();
    } else {
      // 未獲授權
      els.loginSection.classList.add('hidden');
      els.unauthSection.classList.remove('hidden');
      logout(); // 清除 Token
    }
  } catch (error) {
    console.error('登入過程發生錯誤：', error);
    showToast('登入失敗，請重試');
  } finally {
    hideLoading();
  }
}

function logout() {
  accessToken = null;
  currentUser = null;
  els.loginSection.classList.remove('hidden');
  els.unauthSection.classList.add('hidden');
  els.mainContent.classList.add('hidden');
  els.userInfo.classList.add('hidden');
  // 隱藏管理員 Tab，並重置 Tab 到「點餐」頁
  els.tabAdminBtn.classList.add('hidden');
  switchTab('order');
}

// ==============================
// 2. Google Sheets API 封裝
// ==============================

async function fetchSheetData(range) {
  const url = `https://sheets.googleapis.com/v4/spreadsheets/${SPREADSHEET_ID}/values/${range}`;
  const response = await fetch(url, {
    headers: { 'Authorization': `Bearer ${accessToken}` }
  });
  if (!response.ok) throw new Error(`讀取資料失敗: ${range}`);
  return response.json();
}

async function appendSheetData(range, values) {
  const url = `https://sheets.googleapis.com/v4/spreadsheets/${SPREADSHEET_ID}/values/${range}:append?valueInputOption=USER_ENTERED`;
  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${accessToken}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ values: [values] })
  });
  if (!response.ok) throw new Error('寫入資料失敗');
  return response.json();
}

async function clearSheetData(range) {
  const url = `https://sheets.googleapis.com/v4/spreadsheets/${SPREADSHEET_ID}/values/${range}:clear`;
  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${accessToken}`,
      'Content-Type': 'application/json'
    }
  });
  if (!response.ok) throw new Error('清空資料失敗');
  return response.json();
}

async function updateSheetData(range, values) {
  const url = `https://sheets.googleapis.com/v4/spreadsheets/${SPREADSHEET_ID}/values/${range}?valueInputOption=USER_ENTERED`;
  const response = await fetch(url, {
    method: 'PUT',
    headers: {
      'Authorization': `Bearer ${accessToken}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ values: values })
  });
  if (!response.ok) throw new Error('更新資料失敗');
  return response.json();
}

// ==============================
// 3. 業務邏輯與資料讀取
// ==============================

// 檢查使用者權限
async function checkUserPermission(email, defaultName) {
  const data = await fetchSheetData('Users!A2:C');
  const rows = data.values || [];

  for (let row of rows) {
    const [sheetName, sheetEmail, sheetRole] = row;
    if (sheetEmail && sheetEmail.toLowerCase() === email.toLowerCase()) {
      currentUser = {
        name: sheetName || defaultName,
        email: email,
        role: sheetRole
      };
      return true;
    }
  }
  return false;
}

// 載入應用程式所有所需資料
async function loadAppData() {
  showLoading('載入系統資料中...');
  try {
    // 平行取得 Menu、TodayConfig、Orders 資料
    const [menuResp, todayResp, ordersResp] = await Promise.all([
      fetchSheetData('Menu!A2:D'),
      fetchSheetData('TodayConfig!A2:A'),
      fetchSheetData('Orders!A2:F')
    ]);

    // 解析 Menu
    menuData = (menuResp.values || []).map(row => ({
      restaurant: row[0] || '',
      name: row[1] || '',
      price: parseInt(row[2]) || 0,
      category: row[3] || ''
    }));

    // 解析 TodayConfig
    todayRestaurants = (todayResp.values || []).map(row => row[0]);

    // 解析 Orders
    parseOrdersData(ordersResp.values || []);

    // 渲染 UI
    renderAdminRestaurantCheckboxes();
    renderMenu();
    renderOrders();

  } catch (error) {
    console.error('載入資料錯誤：', error);
    showToast('載入資料失敗，請確認試算表 ID 與權限設定');
  } finally {
    hideLoading();
  }
}

// 解析並計算當日訂單（雖然表格內可能有歷史，我們直接全讀並渲染）
function parseOrdersData(rows) {
  ordersData = rows.map(row => ({
    time: row[0] || '',
    email: row[1] || '',
    restaurant: row[2] || '',
    item: row[3] || '',
    price: parseInt(row[4]) || 0,
    note: row[5] || ''
  }));
}

// ==============================
// 4. UI 渲染邏輯
// ==============================

// 渲染管理員的餐廳選項
function renderAdminRestaurantCheckboxes() {
  if (currentUser.role !== '管理員') return;

  els.restaurantCheckboxes.innerHTML = '';
  // 從 Menu 中提取不重複的餐廳名稱
  const uniqueRestaurants = [...new Set(menuData.map(m => m.restaurant))].filter(Boolean);

  uniqueRestaurants.forEach(rest => {
    const label = document.createElement('label');
    label.className = 'checkbox-label';

    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.value = rest;
    // 如果在今天的餐廳清單中，預設打勾
    if (todayRestaurants.includes(rest)) {
      checkbox.checked = true;
    }

    label.appendChild(checkbox);
    label.appendChild(document.createTextNode(rest));

    els.restaurantCheckboxes.appendChild(label);
  });
}

// 渲染餐點卡片
function renderMenu() {
  els.menuContainer.innerHTML = '';

  // 過濾出屬於「今日開放餐廳」的餐點
  const availableItems = menuData.filter(item => todayRestaurants.includes(item.restaurant));

  if (availableItems.length === 0) {
    els.emptyMenuMessage.classList.remove('hidden');
    return;
  }

  els.emptyMenuMessage.classList.add('hidden');

  availableItems.forEach((item, index) => {
    const card = document.createElement('div');
    card.className = 'menu-item';

    card.innerHTML = `
      <div class="menu-item-header">
        <div>
          <div class="menu-item-title">${item.name}</div>
          <div class="menu-item-restaurant">${item.restaurant} • ${item.category}</div>
        </div>
        <div class="menu-item-price">$${item.price}</div>
      </div>
      <input type="text" id="note-${index}" placeholder="備註 (如：不要菜脯、微糖少冰)">
      <button class="btn-primary" onclick="submitOrder(${index}, '${item.restaurant}', '${item.name}', ${item.price})">點餐</button>
    `;
    els.menuContainer.appendChild(card);
  });
}

// 渲染訂單列表
function renderOrders() {
  els.ordersTbody.innerHTML = '';
  let total = 0;

  ordersData.forEach(order => {
    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td>${order.time}</td>
      <td>${order.email}</td>
      <td>${order.restaurant}</td>
      <td>${order.item}</td>
      <td>$${order.price}</td>
      <td>${order.note}</td>
    `;
    els.ordersTbody.appendChild(tr);
    total += order.price;
  });

  els.totalAmount.textContent = total;
}

// ==============================
// 5. 互動功能 (送出訂單、儲存設定等)
// ==============================

// 送出點餐
window.submitOrder = async function (index, restaurant, itemName, price) {
  const noteInput = document.getElementById(`note-${index}`);
  const note = noteInput ? noteInput.value.trim() : '';

  // 格式化當下時間 YYYY/MM/DD HH:mm
  const now = new Date();
  const timeStr = `${now.getFullYear()}/${String(now.getMonth() + 1).padStart(2, '0')}/${String(now.getDate()).padStart(2, '0')} ${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;

  const orderRow = [timeStr, currentUser.email, restaurant, itemName, price, note];

  showLoading('送出訂單中...');
  try {
    await appendSheetData('Orders!A:F', orderRow);
    showToast('點餐成功！');
    if (noteInput) noteInput.value = ''; // 清空輸入框

    // 重新載入訂單
    const ordersResp = await fetchSheetData('Orders!A2:F');
    parseOrdersData(ordersResp.values || []);
    renderOrders();

  } catch (error) {
    console.error('送出訂單失敗：', error);
    showToast('送出失敗，請重試');
  } finally {
    hideLoading();
  }
};

// 儲存今日餐廳設定
async function saveTodayRestaurants() {
  const checkboxes = els.restaurantCheckboxes.querySelectorAll('input[type="checkbox"]:checked');
  const selectedRestaurants = Array.from(checkboxes).map(cb => cb.value);

  showLoading('儲存設定中...');
  try {
    // 1. 先清空現有的 TodayConfig
    await clearSheetData('TodayConfig!A2:A');

    // 2. 寫入新的設定
    if (selectedRestaurants.length > 0) {
      const values = selectedRestaurants.map(r => [r]);
      await updateSheetData(`TodayConfig!A2:A${1 + values.length}`, values);
    }

    // 3. 更新本地狀態並重新渲染
    todayRestaurants = selectedRestaurants;
    renderMenu();
    showToast('今日餐廳設定已更新！');

  } catch (error) {
    console.error('儲存設定失敗：', error);
    showToast('儲存失敗');
  } finally {
    hideLoading();
  }
}

// 清空所有點餐紀錄
async function clearAllOrders() {
  if (!confirm('警告：這將會清空「所有」歷史點餐紀錄（僅保留標題），確定要執行嗎？')) {
    return;
  }

  showLoading('清空紀錄中...');
  try {
    await clearSheetData('Orders!A2:F');
    ordersData = []; // 清空本地狀態
    renderOrders(); // 重新渲染
    showToast('訂單紀錄已清空');
  } catch (error) {
    console.error('清空紀錄失敗：', error);
    showToast('清空失敗');
  } finally {
    hideLoading();
  }
}

// 一鍵複製訂單功能
async function copyOrdersToClipboard() {
  if (ordersData.length === 0) {
    showToast('目前沒有任何訂單可複製');
    return;
  }

  // 將訂單組合成文字格式
  let text = '📋 今日訂單明細\n===================\n';

  // 按餐廳分組
  const groupedOrders = {};
  ordersData.forEach(order => {
    if (!groupedOrders[order.restaurant]) groupedOrders[order.restaurant] = [];
    groupedOrders[order.restaurant].push(order);
  });

  for (const [rest, orders] of Object.entries(groupedOrders)) {
    text += `\n🏠 【${rest}】\n`;
    orders.forEach(o => {
      const noteStr = o.note ? ` (${o.note})` : '';
      text += `- ${o.item} $${o.price} / ${o.email.split('@')[0]}${noteStr}\n`;
    });
  }

  const total = ordersData.reduce((sum, o) => sum + o.price, 0);
  text += `\n===================\n總計：$${total} 元`;

  try {
    await navigator.clipboard.writeText(text);
    showToast('已複製到剪貼簿！可直接貼上至 LINE');
  } catch (err) {
    console.error('複製失敗:', err);
    showToast('複製失敗，您的瀏覽器可能不支援此功能');
  }
}

// ==============================
// 6. 輔助功能
// ==============================

function showLoading(text) {
  els.loadingOverlay.querySelector('.loading-text').textContent = text;
  els.loadingOverlay.classList.remove('hidden');
}

function hideLoading() {
  els.loadingOverlay.classList.add('hidden');
}

let toastTimeout;
function showToast(message) {
  els.toast.textContent = message;
  els.toast.classList.remove('hidden');

  clearTimeout(toastTimeout);
  toastTimeout = setTimeout(() => {
    els.toast.classList.add('hidden');
  }, 3000);
}
