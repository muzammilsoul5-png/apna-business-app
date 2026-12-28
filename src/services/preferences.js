import { LocalDB } from '../db/storage.js';

const THEME_KEY = 'ui_theme';
const LANG_KEY = 'ui_lang';

let currentTheme = 'light';
let currentLang = 'en';

const DICT = {
  en: {
    dashboard: 'Dashboard',
    classes: 'Classes',
    students: 'Students & Excel',
    attendance: 'Attendance',
    fees: 'Fees & Challans',
    pos: 'POS Billing',
    stock: 'Stock & Excel',
    khata: 'Khata / Parties',
    sales: 'Sales History',
    healthcare: 'OPD Tokens & Patients',
    services: 'Job Cards & Repairs',
    food: 'Menu & KOT Orders',
    hospitality: 'Rooms & Bookings',
    expenses: 'Cashbook & Expenses',
    reports: 'Reports',
    sync: 'Sync & Backup',
    settings: 'Settings',
    short_dashboard: 'Home',
    short_classes: 'Classes',
    short_students: 'Students',
    short_attendance: 'Attend',
    short_fees: 'Fees',
    short_pos: 'POS',
    short_stock: 'Stock',
    short_khata: 'Khata',
    short_sales: 'Sales',
    short_healthcare: 'OPD',
    short_services: 'Jobs',
    short_food: 'KOT',
    short_hospitality: 'Rooms',
    short_expenses: 'Cash',
    short_reports: 'Reports',
    short_sync: 'Sync',
    short_settings: 'Settings',
    school_app: 'School App',
    pos_app: 'POS & Khata',
    sync_btn: 'Sync',
    demo_mode: 'Demo Mode',
  },
  ur: {
    dashboard: 'ڈیش بورڈ',
    classes: 'کلاسز',
    students: 'طلباء اور ایکسل',
    attendance: 'حاضری',
    fees: 'فیس اور چالان',
    pos: 'پی او ایس بلنگ',
    stock: 'اسٹاک اور ایکسل',
    khata: 'کھاتہ / پارٹیز',
    sales: 'سیلز ہسٹری',
    healthcare: 'او پی ڈی اور مریض',
    services: 'جاب کارڈز اور ریپیئر',
    food: 'مینو اور آرڈرز',
    hospitality: 'کمرے اور بکنگ',
    expenses: 'کیش بک اور اخراجات',
    reports: 'رپورٹس',
    sync: 'سنک اور بیک اپ',
    settings: 'سیٹنگز',
    short_dashboard: 'ہوم',
    short_classes: 'کلاسز',
    short_students: 'طلباء',
    short_attendance: 'حاضری',
    short_fees: 'فیس',
    short_pos: 'بلنگ',
    short_stock: 'اسٹاک',
    short_khata: 'کھاتہ',
    short_sales: 'سیلز',
    short_healthcare: 'او پی ڈی',
    short_services: 'جابز',
    short_food: 'آرڈرز',
    short_hospitality: 'کمرے',
    short_expenses: 'کیش',
    short_reports: 'رپورٹس',
    short_sync: 'سنک',
    short_settings: 'سیٹنگز',
    school_app: 'اسکول ایپ',
    pos_app: 'پی او ایس اور کھاتہ',
    sync_btn: 'سنک کریں',
    demo_mode: 'ڈیمو موڈ',
  },
};

function applyDom() {
  try {
    const html = document.documentElement;
    html.classList.toggle('dark', currentTheme === 'dark');
    html.setAttribute('dir', currentLang === 'ur' ? 'rtl' : 'ltr');
    html.setAttribute('lang', currentLang === 'ur' ? 'ur' : 'en');
  } catch {
    // ignore
  }
}

export const Preferences = {
  async init() {
    try {
      const lsTheme = localStorage.getItem(THEME_KEY);
      const lsLang = localStorage.getItem(LANG_KEY);
      if (lsTheme === 'dark' || lsTheme === 'light') currentTheme = lsTheme;
      if (lsLang === 'ur' || lsLang === 'en') currentLang = lsLang;
      applyDom();

      const [dbTheme, dbLang] = await Promise.all([
        LocalDB.getMeta(THEME_KEY, currentTheme),
        LocalDB.getMeta(LANG_KEY, currentLang),
      ]);
      if (dbTheme === 'dark' || dbTheme === 'light') currentTheme = dbTheme;
      if (dbLang === 'ur' || dbLang === 'en') currentLang = dbLang;
      applyDom();
    } catch {
      applyDom();
    }
  },

  getTheme() {
    return currentTheme;
  },

  getLang() {
    return currentLang;
  },

  async setTheme(theme) {
    currentTheme = theme === 'dark' ? 'dark' : 'light';
    applyDom();
    try {
      localStorage.setItem(THEME_KEY, currentTheme);
      await LocalDB.setMeta(THEME_KEY, currentTheme);
    } catch {
      // ignore
    }
    return currentTheme;
  },

  async toggleTheme() {
    return this.setTheme(currentTheme === 'dark' ? 'light' : 'dark');
  },

  async setLang(lang) {
    currentLang = lang === 'ur' ? 'ur' : 'en';
    applyDom();
    try {
      localStorage.setItem(LANG_KEY, currentLang);
      await LocalDB.setMeta(LANG_KEY, currentLang);
    } catch {
      // ignore
    }
    return currentLang;
  },

  async toggleLang() {
    return this.setLang(currentLang === 'ur' ? 'en' : 'ur');
  },

  t(key, fallback = '') {
    return DICT[currentLang]?.[key] || DICT.en[key] || fallback || key;
  },
};
