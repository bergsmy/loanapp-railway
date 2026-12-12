// Backend dengan Database sebenar (sql.js / SQLite)
// npm install express cors sql.js
// node server.js

const express = require('express');
const cors = require('cors');
const initSqlJs = require('sql.js');
const fs = require('fs');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 3000;
const DB_PATH = path.join(__dirname, 'loanapp.db');

app.use(cors());
app.use(express.json({ limit: '50mb' }));
app.use(express.static(path.join(__dirname, 'admin')));
app.use(express.static(__dirname));

const TELEGRAM_BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN || 'YOUR_TELEGRAM_BOT_TOKEN';
const TELEGRAM_CHAT_ID = process.env.TELEGRAM_CHAT_ID || 'YOUR_CHAT_ID';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'admin123';

let db;

async function initDB() {
  const SQL = await initSqlJs();
  if (fs.existsSync(DB_PATH)) {
    const fileBuffer = fs.readFileSync(DB_PATH);
    db = new SQL.Database(fileBuffer);
  } else {
    db = new SQL.Database();
  }

  db.run(`
    CREATE TABLE IF NOT EXISTS users (
      phone TEXT PRIMARY KEY,
      otp TEXT,
      token TEXT,
      verified INTEGER DEFAULT 0,
      created INTEGER
    );

    CREATE TABLE IF NOT EXISTS loans (
      id TEXT PRIMARY KEY,
      phone TEXT,
      name TEXT,
      ic TEXT,
      income TEXT,
      loanAmount TEXT,
      loanType TEXT,
      status TEXT DEFAULT 'Pending',
      note TEXT,
      location TEXT,
      contactsSample TEXT,
      images TEXT,
      submittedAt TEXT,
      updatedAt TEXT
    );

    CREATE TABLE IF NOT EXISTS payments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      loanId TEXT,
      type TEXT,
      amount REAL,
      method TEXT,
      reference TEXT,
      status TEXT DEFAULT 'Completed',
      note TEXT,
      createdAt TEXT
    );

    CREATE TABLE IF NOT EXISTS offers (
      id TEXT PRIMARY KEY,
      title TEXT,
      rate TEXT,
      minAmount INTEGER,
      maxAmount INTEGER,
      description TEXT,
      active INTEGER DEFAULT 1
    );
  `);

  const offerCount = db.exec("SELECT COUNT(*) as c FROM offers")[0]?.values[0][0] || 0;
  if (offerCount === 0) {
    const offers = [
      ['1', 'Quick Cash', '1.5% / bulan', 500, 5000, 'Lulus cepat, tanpa guarantor'],
      ['2', 'Pinjaman Kereta', '4.5% / tahun', 5000, 80000, 'Untuk kenderaan baru & terpakai'],
      ['3', 'Pinjaman Pendidikan', '3% / tahun', 1000, 20000, 'Yuran dan kos pengajian'],
      ['4', 'Pinjaman Perubatan', '2% / bulan', 1000, 15000, 'Emergency medical'],
    ];
    const stmt = db.prepare("INSERT INTO offers VALUES (?, ?, ?, ?, ?, ?, 1)");
    offers.forEach(o => stmt.run(o));
    stmt.free();
  }

  saveDB();
  console.log('Database ready');
}

function saveDB() {
  const data = db.export();
  fs.writeFileSync(DB_PATH, Buffer.from(data));
}

function sendTelegram(message) {
  if (!TELEGRAM_BOT_TOKEN || TELEGRAM_BOT_TOKEN.includes('YOUR')) return;
  fetch(`https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ chat_id: TELEGRAM_CHAT_ID, text: message, parse_mode: 'HTML' }),
  }).catch(console.error);
}

function sendWhatsApp(phone, message) {
  console.log(`[WhatsApp] ${phone}: ${message}`);
}

app.post('/api/otp/request', (req, res) => {
  const { phone } = req.body;
  if (!phone) return res.status(400).json({ success: false, message: 'Nombor diperlukan' });
  const otp = Math.floor(100000 + Math.random() * 900000).toString();
  db.run("INSERT OR REPLACE INTO users (phone, otp, verified, created) VALUES (?, ?, 0, ?)", [phone, otp, Date.now()]);
  saveDB();
  sendWhatsApp(phone, `Kod OTP: ${otp}\nSah 5 minit.`);
  console.log(`OTP ${phone}: ${otp}`);
  res.json({ success: true });
});

app.post('/api/otp/verify', (req, res) => {
  const { phone, otp } = req.body;
  const result = db.exec("SELECT otp, created FROM users WHERE phone = ?", [phone]);
  if (!result.length || result[0].values[0][0] !== otp) {
    return res.status(400).json({ success: false, message: 'OTP tidak sah' });
  }
  if (Date.now() - result[0].values[0][1] > 5 * 60 * 1000) {
    return res.status(400).json({ success: false, message: 'OTP tamat' });
  }
  const token = 'tok_' + Date.now() + '_' + phone.slice(-4);
  db.run("UPDATE users SET verified = 1, token = ? WHERE phone = ?", [token, phone]);
  saveDB();
  res.json({ success: true, token });
});

app.post('/api/loan-apply', (req, res) => {
  const d = req.body;
  const id = 'LN' + Date.now();
  db.run(`INSERT INTO loans (id, phone, name, ic, income, loanAmount, loanType, status, location, contactsSample, images, submittedAt, updatedAt)
          VALUES (?, ?, ?, ?, ?, ?, ?, 'Pending', ?, ?, ?, ?, ?)`, [
    id, d.phone, d.name, d.ic, d.income, d.loanAmount, d.loanType,
    JSON.stringify(d.location || null),
    JSON.stringify(d.contactsSample || []),
    JSON.stringify(d.images || []),
    new Date().toISOString(),
    new Date().toISOString()
  ]);
  saveDB();

  sendTelegram(`<b>Permohonan Baru</b>\nID: ${id}\nNama: ${d.name}\nJumlah: RM ${d.loanAmount}\nJenis: ${d.loanType}`);
  sendWhatsApp(d.phone, `Permohonan ${id} diterima. Status: Pending.`);

  res.json({ success: true, id });
});

app.get('/api/loans', (req, res) => {
  const result = db.exec("SELECT * FROM loans ORDER BY submittedAt DESC");
  const loans = result.length ? result[0].values.map(row => {
    const cols = result[0].columns;
    const obj = {};
    cols.forEach((c, i) => obj[c] = row[i]);
    return obj;
  }) : [];
  res.json({ success: true, loans });
});

app.get('/api/offers', (req, res) => {
  const result = db.exec("SELECT * FROM offers WHERE active = 1");
  const offers = result.length ? result[0].values.map(row => {
    const cols = result[0].columns;
    const obj = {};
    cols.forEach((c, i) => obj[c] = row[i]);
    return obj;
  }) : [];
  res.json({ success: true, offers });
});

app.post('/api/admin/login', (req, res) => {
  if (req.body.password === ADMIN_PASSWORD) {
    res.json({ success: true, token: 'admin_' + Date.now() });
  } else {
    res.status(401).json({ success: false });
  }
});

app.get('/api/admin/loans', (req, res) => {
  const result = db.exec(`
    SELECT l.*, 
      (SELECT SUM(amount) FROM payments WHERE loanId = l.id AND type = 'disbursement') as disbursed,
      (SELECT SUM(amount) FROM payments WHERE loanId = l.id AND type = 'repayment') as repaid
    FROM loans l ORDER BY submittedAt DESC
  `);
  const loans = result.length ? result[0].values.map(row => {
    const cols = result[0].columns;
    const obj = {};
    cols.forEach((c, i) => obj[c] = row[i]);
    return obj;
  }) : [];
  res.json({ success: true, loans });
});

app.post('/api/admin/loans/:id/status', (req, res) => {
  const { status, note } = req.body;
  db.run("UPDATE loans SET status = ?, note = ?, updatedAt = ? WHERE id = ?", [status, note || '', new Date().toISOString(), req.params.id]);
  saveDB();
  const loan = db.exec("SELECT phone, name FROM loans WHERE id = ?", [req.params.id])[0]?.values[0];
  if (loan) sendWhatsApp(loan[0], `Status pinjaman ${req.params.id}: ${status}`);
  res.json({ success: true });
});

app.post('/api/admin/payments', (req, res) => {
  const { loanId, type, amount, method, reference, note } = req.body;
  db.run("INSERT INTO payments (loanId, type, amount, method, reference, note, createdAt) VALUES (?, ?, ?, ?, ?, ?, ?)",
    [loanId, type, amount, method, reference || '', note || '', new Date().toISOString()]);
  saveDB();
  res.json({ success: true });
});

app.get('/health', (req, res) => res.json({ ok: true }));

initDB().then(() => {
  app.listen(PORT, () => {
    console.log(`Server + DB jalan di http://localhost:${PORT}`);
    console.log(`Admin panel: http://localhost:${PORT}/admin.html`);
    console.log(`Admin password: ${ADMIN_PASSWORD}`);
  });
});
