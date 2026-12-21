const path = require('path');
const fs = require('fs');
const Database = require('better-sqlite3');

const dbPath = path.resolve(process.env.STORE_DB_PATH || path.join(__dirname, 'data', 'store.db'));
const dataDir = path.dirname(dbPath);
if (!fs.existsSync(dataDir)) {
  fs.mkdirSync(dataDir, { recursive: true });
}
const db = new Database(dbPath);

// High-concurrency optimizations for 20,000+ customers
db.pragma('journal_mode = WAL');
db.pragma('synchronous = NORMAL');
db.pragma('cache_size = -32000');
db.pragma('foreign_keys = ON');
db.pragma('temp_store = MEMORY');

db.exec(`
  CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS products (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    description TEXT NOT NULL,
    category TEXT NOT NULL DEFAULT 'تنظيم وفرش داخلي',
    price_usd REAL NOT NULL,
    old_price_usd REAL,
    stock INTEGER NOT NULL DEFAULT 25,
    colors_json TEXT NOT NULL DEFAULT '["أسود"]',
    image_url TEXT DEFAULT '',
    icon TEXT NOT NULL DEFAULT 'sparkles',
    is_new INTEGER NOT NULL DEFAULT 1,
    is_active INTEGER NOT NULL DEFAULT 1,
    sold_count INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS orders (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    order_code TEXT NOT NULL UNIQUE,
    customer_name TEXT NOT NULL,
    customer_phone TEXT NOT NULL,
    governorate TEXT NOT NULL,
    address TEXT NOT NULL DEFAULT '',
    payment_method TEXT NOT NULL,
    notes TEXT NOT NULL DEFAULT '',
    currency_used TEXT NOT NULL DEFAULT 'USD',
    syp_rate_snapshot REAL NOT NULL,
    total_usd REAL NOT NULL,
    status TEXT NOT NULL DEFAULT 'new',
    items_json TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE INDEX IF NOT EXISTS idx_products_active_cat ON products(is_active, category, id DESC);
  CREATE INDEX IF NOT EXISTS idx_products_new ON products(is_active, is_new, id DESC);
  CREATE INDEX IF NOT EXISTS idx_orders_code ON orders(order_code);
  CREATE INDEX IF NOT EXISTS idx_orders_phone ON orders(customer_phone);
  CREATE INDEX IF NOT EXISTS idx_orders_status_date ON orders(status, id DESC);
`);

const defaultSettings = {
  whatsapp_number: '963953468108',
  syp_rate: '15000',
  store_name: 'حُصَري للتجارة',
  store_subtitle: 'عالم زينة وإكسسوارات السيارات — جملة ومفرّق',
  announcement: '📍 دمشق – الحلبوني – سوق زينة السيارات (مقابل دوار الفحامة أو البحرة) • جملة ومفرّق • توصيل داخل دمشق وشحن لجميع المحافظات 📞 0953468108',
  // New installations set this through ADMIN_INITIAL_PIN; never ship a known default PIN.
  admin_pin: ''
};

const insertSetting = db.prepare('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)');
for (const [k, v] of Object.entries(defaultSettings)) {
  insertSetting.run(k, v);
}

const productCount = db.prepare('SELECT COUNT(*) AS cnt FROM products').get().cnt;
if (productCount === 0) {
  const seedProducts = [
    // Essential Car Accessories Catalog (with crystal-clear photos & short descriptions)
    {
      name: 'زجاجة معطر سيارة معلّقة فاخرة للمرآة',
      description: 'عطر فرنسي مركز يدوم طويلاً داخل زجاجة أنيقة بغطاء خشبي تعلّق على المرآة الداخلية.',
      category: 'عناية وعطور',
      price_usd: 5,
      old_price_usd: null,
      stock: 90,
      colors: ['عود ملكي', 'نسيم البحر', 'فانيلا سوداء'],
      image_url: '/uploads/hanging-perfume.jpg',
      icon: 'scent',
      is_new: 0,
      sold_count: 215
    },
    {
      name: 'حامل جوال مغناطيسي 360° لفتحة المكيف',
      description: 'تثبيت مغناطيسي فائق القوة مع دوران حر 360 درجة دون حجب الهواء، مناسب لجميع الهواتف.',
      category: 'إلكترونيات وطوارئ',
      price_usd: 9,
      old_price_usd: 12,
      stock: 65,
      colors: ['أسود', 'كروم/فضي'],
      image_url: '/uploads/magnetic-holder.jpg',
      icon: 'phone',
      is_new: 0,
      sold_count: 164
    },
    {
      name: 'شاحن سيارة سريع PD + USB مع شاشة فولتية',
      description: 'شاحن معدني فائق السرعة بمنفذي Type-C و USB مع شاشة رقمية لمراقبة فولت بطارية السيارة.',
      category: 'إلكترونيات وطوارئ',
      price_usd: 10,
      old_price_usd: null,
      stock: 70,
      colors: ['أسود', 'كروم/فضي'],
      image_url: '/uploads/pd-car-charger.jpg',
      icon: 'bolt',
      is_new: 0,
      sold_count: 198
    },
    {
      name: 'غطاء مقود رياضي كاربون فايبر',
      description: 'قبضة رياضية مريحة مانعة للانزلاق بخياطة متينة ومظهر كاربون فخم (مقاس قياسي 38 سم).',
      category: 'تنظيم وفرش داخلي',
      price_usd: 14,
      old_price_usd: null,
      stock: 45,
      colors: ['أحمر', 'أسود'],
      image_url: '/uploads/steering-carbon.jpg',
      icon: 'steering',
      is_new: 0,
      sold_count: 132
    },
    {
      name: 'طقم لمبات LED أمامية توربو 6000K',
      description: 'إضاءة بيضاء صافية قوية بدون تشتيت مع مروحة تبريد مدمجة وعمر تشغيلي طويل.',
      category: 'إضاءة LED',
      price_usd: 28,
      old_price_usd: 34,
      stock: 32,
      colors: ['أبيض ثلجي 6000K'],
      image_url: '/uploads/led-headlights.jpg',
      icon: 'headlight',
      is_new: 0,
      sold_count: 89
    },
    {
      name: 'طقم فرش أرضية جلدية 5D مطرّزة',
      description: 'فرش أرضية جلد متين مقاوم للماء والغبار بحواف مرتفعة تحمي أرضية السيارة بالكامل.',
      category: 'تنظيم وفرش داخلي',
      price_usd: 38,
      old_price_usd: 45,
      stock: 25,
      colors: ['أسود بخياطة حمراء', 'أسود سادة', 'بيج'],
      image_url: '/uploads/floor-mats-5d.jpg',
      icon: 'grid',
      is_new: 0,
      sold_count: 94
    },
    {
      name: 'طقم كفرات مقاعد رياضية جلد فاخر',
      description: 'طقم متكامل يحمي المقاعد الأصلية ويمنح المقصورة مظهراً رياضياً فخماً مع دعامات مريحة للظهر.',
      category: 'تنظيم وفرش داخلي',
      price_usd: 48,
      old_price_usd: 58,
      stock: 18,
      colors: ['أحمر × أسود', 'أسود كامل'],
      image_url: '/uploads/seat-covers-sport.jpg',
      icon: 'seat',
      is_new: 0,
      sold_count: 73
    },
    {
      name: 'داش كام أمامية وخلفية Full HD 1080P',
      description: 'تسجيل مستمر عالي الوضوح للطريق من الأمام والخلف مع رؤية ليلية وحساس صدمات ذكي.',
      category: 'إلكترونيات وطوارئ',
      price_usd: 45,
      old_price_usd: 55,
      stock: 20,
      colors: ['أسود'],
      image_url: '/uploads/dashcam-hd.png',
      icon: 'camera',
      is_new: 0,
      sold_count: 61
    },
    {
      name: 'شاشة ذكية 10 بوصة لاسلكية CarPlay & Android Auto',
      description: 'شاشة لمس عريضة تركب على التابلو بسهولة وتدعم الخرائط والبلوتوث وكاميرا الرجوع.',
      category: 'إلكترونيات وطوارئ',
      price_usd: 79,
      old_price_usd: 95,
      stock: 15,
      colors: ['أسود'],
      image_url: '/uploads/carplay-10inch.jpg',
      icon: 'phone',
      is_new: 0,
      sold_count: 47
    },

    // =====================================================
    // Authentic Products Published on @hosary.trading
    // =====================================================
    {
      name: 'مبخرة ومعطر السيارة الذكي مع ليزر نجوم للسقف',
      description: 'مبخرة عطر إلكترونية تعطّر أجواء المقصورة تلقائياً مع إضاءة أنيقة وليزر ضوئي يرسم نجوماً ساحرة على سقف السيارة.',
      category: 'عناية وعطور',
      price_usd: 18,
      old_price_usd: 23,
      stock: 35,
      colors: ['أسود معدني', 'كروم/فضي'],
      image_url: '/uploads/aroma-laser.jpg',
      icon: 'scent',
      is_new: 1,
      sold_count: 88
    },
    {
      name: 'منظّم بين الكرسي والكونسول مع إضاءة RGB وشاحن',
      description: 'تنظيم وإضاءة وشحن بقطعة واحدة! يرتّب أغراضك بين المقاعد ومزوّد بإضاءة LED RGB متعددة الألوان ومنافذ شحن للجوال.',
      category: 'تنظيم وفرش داخلي',
      price_usd: 19,
      old_price_usd: 24,
      stock: 40,
      colors: ['أسود (طقم قطعتين)', 'قطعة واحدة'],
      image_url: '/uploads/seat-gap-rgb.jpg',
      icon: 'sparkles',
      is_new: 1,
      sold_count: 76
    },
    {
      name: 'صندوق تنظيم أمتعة السيارة الفاخر (جلد / قماش)',
      description: 'يجمع عدّة السيارة وأغراض التنظيف بمكان واحد مرتب داخل الصندوق الخلفي؛ متوفر بالجلد (كبير وصغير) وبالقماش لجميع ماركات السيارات.',
      category: 'تنظيم وفرش داخلي',
      price_usd: 22,
      old_price_usd: 28,
      stock: 30,
      colors: ['جلد قياس كبير', 'جلد قياس صغير', 'قماش عملي'],
      image_url: '/uploads/trunk-organizer.jpg',
      icon: 'package',
      is_new: 1,
      sold_count: 92
    },
    {
      name: 'جهاز طوارئ السيارة 4 بـ 1 (بوستر + منفاخ + كشاف + باوربانك)',
      description: 'رفيق السفر والطريق: بوستر لتشغيل السيارة عند فراغ البطارية، منفاخ رقمي للإطارات، بيل إضاءة ليلي، وشاحن للموبايل.',
      category: 'إلكترونيات وطوارئ',
      price_usd: 46,
      old_price_usd: 55,
      stock: 22,
      colors: ['أسود'],
      image_url: '/uploads/booster-4in1.jpg',
      icon: 'gauge',
      is_new: 1,
      sold_count: 68
    },
    {
      name: 'مكنسة السيارة اللاسلكية GEATIX GE-121 بقوة 110 واط',
      description: 'قوة شفط جبارة 110W فعلي مع 3 سرعات وبطارية قابلة للشحن، مزودة برؤوس للزوايا الضيقة والمقاعد وفلتر قابل للغسل.',
      category: 'عناية وتنظيف',
      price_usd: 25,
      old_price_usd: 31,
      stock: 28,
      colors: ['فضي × أسود', 'أسود'],
      image_url: '/uploads/vacuum-ge121.jpg',
      icon: 'bolt',
      is_new: 1,
      sold_count: 81
    },
    {
      name: 'إضاءة LED RGB للتابلو والمقصورة (تشغيل USB)',
      description: 'إضاءة محيطية RGB بجميع الألوان تضيف لمسة فخامة وأجواء ليلية مميزة لتابلو سيارتك مع تشغيل سهل ومباشر عبر منفذ USB.',
      category: 'إضاءة LED',
      price_usd: 15,
      old_price_usd: 19,
      stock: 50,
      colors: ['متعدد الألوان RGB'],
      image_url: '/uploads/dashboard-rgb-led.jpg',
      icon: 'light',
      is_new: 1,
      sold_count: 114
    },
    {
      name: 'سارية علم سوريا للسيارات بنظام الشفط',
      description: 'قاعدة شفط متينة تثبّت مباشرة على صاج السيارة بسهولة تامة دون حفر أو تعديل، بتصميم كروم أنيق ومظهر فخم.',
      category: 'إكسسوارات خارجية',
      price_usd: 12,
      old_price_usd: null,
      stock: 60,
      colors: ['قاعدة شفط مع العلم'],
      image_url: '/uploads/syria-suction-flagpole.jpg',
      icon: 'car',
      is_new: 1,
      sold_count: 145
    },
    {
      name: 'العلم السوري لغطاء محرك السيارة (قماش ساتان)',
      description: 'قماش ساتان بخامة مميزة مزوّد بمطاط لسهولة التركيب والتثبيت، يناسب جميع قياسات السيارات ويغطي غطاء المحرك بأناقة.',
      category: 'إكسسوارات خارجية',
      price_usd: 14,
      old_price_usd: null,
      stock: 55,
      colors: ['مقاس شامل (ساتان بمطاط)'],
      image_url: '/uploads/syria-hood-flag.jpg',
      icon: 'car',
      is_new: 1,
      sold_count: 130
    },
    {
      name: 'بخاخ مانع غباش الزجاج SSM Clear to Go (100 مل)',
      description: 'ودّع غباش البللور بالشتاء! يمنع تعرّق زجاج السيارة من الداخل ويمنحك رؤية واضحة وآمنة في الأجواء الباردة والماطرة.',
      category: 'عناية وتنظيف',
      price_usd: 6,
      old_price_usd: 8,
      stock: 80,
      colors: ['عبوة 100 مل'],
      image_url: '/uploads/antifog-spray.jpg',
      icon: 'sparkles',
      is_new: 1,
      sold_count: 105
    }
  ];

  const insertProd = db.prepare(`
    INSERT INTO products (name, description, category, price_usd, old_price_usd, stock, colors_json, image_url, icon, is_new, sold_count)
    VALUES (@name, @description, @category, @price_usd, @old_price_usd, @stock, @colors_json, @image_url, @icon, @is_new, @sold_count)
  `);

  const seedTx = db.transaction((items) => {
    for (const item of items) {
      insertProd.run({
        ...item,
        colors_json: JSON.stringify(item.colors)
      });
    }
  });
  seedTx(seedProducts);

  const insertOrder = db.prepare(`
    INSERT INTO orders (order_code, customer_name, customer_phone, governorate, address, payment_method, notes, currency_used, syp_rate_snapshot, total_usd, status, items_json)
    VALUES (@order_code, @customer_name, @customer_phone, @governorate, @address, @payment_method, @notes, @currency_used, @syp_rate_snapshot, @total_usd, @status, @items_json)
  `);

  insertOrder.run({
    order_code: 'HSR-1001',
    customer_name: 'أحمد الخليل',
    customer_phone: '0944123456',
    governorate: 'دمشق',
    address: 'المزة - أوتوستراد قرب الساحة',
    payment_method: 'شام كاش',
    notes: 'الرجاء الاتصال قبل التوصيل بنصف ساعة',
    currency_used: 'USD',
    syp_rate_snapshot: 15000,
    total_usd: 31,
    status: 'new',
    items_json: JSON.stringify([
      { id: 14, name: 'مكنسة السيارة اللاسلكية GEATIX GE-121 بقوة 110 واط', color: 'فضي × أسود', qty: 1, price_usd: 25 },
      { id: 18, name: 'بخاخ مانع غباش الزجاج SSM Clear to Go (100 مل)', color: 'عبوة 100 مل', qty: 1, price_usd: 6 }
    ])
  });

  insertOrder.run({
    order_code: 'HSR-1002',
    customer_name: 'سامر العلي',
    customer_phone: '0933987654',
    governorate: 'حلب',
    address: 'الفرقان - الشارع الرئيسي',
    payment_method: 'الدفع عند مركز حصري',
    notes: 'كيا سيراتو 2021',
    currency_used: 'SYP',
    syp_rate_snapshot: 15000,
    total_usd: 41,
    status: 'processing',
    items_json: JSON.stringify([
      { id: 12, name: 'صندوق تنظيم أمتعة السيارة الفاخر (جلد / قماش)', color: 'جلد قياس كبير', qty: 1, price_usd: 22 },
      { id: 11, name: 'منظّم بين الكرسي والكونسول مع إضاءة RGB وشاحن', color: 'أسود (طقم قطعتين)', qty: 1, price_usd: 19 }
    ])
  });
}

module.exports = db;
