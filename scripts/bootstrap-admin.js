'use strict';
const crypto = require('node:crypto');
const { openDatabase } = require('../db/database');
const { hashPassword, validatePasswordStrength } = require('../lib/security');

function ask(question, hidden=false) {
  return new Promise(resolve => {
    const stdin=process.stdin, stdout=process.stdout;
    stdout.write(question);
    if (!hidden) return stdin.once('data',b=>resolve(String(b).trim()));
    stdin.setRawMode?.(true); stdin.resume(); let value='';
    const onKey=b=>{const s=String(b);if(s==='\u0003'){process.exit(130);}if(s==='\r'||s==='\n'){stdin.off('data',onKey);stdin.setRawMode?.(false);stdout.write('\n');resolve(value);}else if(s==='\u007f'){value=value.slice(0,-1);}else if(s>=' '&&s<='~')value+=s;};
    stdin.on('data',onKey);
  });
}

(async()=>{
  const {db,audit}=openDatabase();
  try {
    if(db.prepare("SELECT 1 FROM users WHERE role='admin' AND admin_level='superadmin' LIMIT 1").get()) throw new Error('A platform owner already exists. Bootstrap is a one-time platform-owner operation.');
    const name=await ask('Platform owner full name: ');
    const email=(await ask('Platform owner email: ')).toLowerCase();
    const mobile=await ask('Platform owner mobile (10 digits, optional): ');
    const password=await ask('New administrator password (hidden): ',true);
    const issue=validatePasswordStrength(password); if(issue)throw new Error(issue);
    if(!name||name.length>100||!/^\S+@\S+\.\S+$/.test(email))throw new Error('A name and valid email are required.');
    if(mobile && !/^[6-9]\d{9}$/.test(mobile))throw new Error('Mobile number must be 10 digits.');
    const id=`USR-OWNER-${crypto.randomBytes(6).toString('hex').toUpperCase()}`;
    const now=new Date().toISOString();
    db.prepare(`INSERT INTO users(id,role,admin_level,name,mobile,email,password_hash,verified,verification_status,language,created_at)
      VALUES(?,'admin','superadmin',?,?,?, ?,1,'Verified','English',?)`).run(id,name,mobile||null,email,hashPassword(password),now);
    audit(id,'superadmin','SUPERADMIN_BOOTSTRAPPED','user',id,'One-time initial platform owner setup');
    console.log(`Initial super-admin created for ${email}. Store credentials in an approved password manager.`);
  } finally { db.close(); }
})().catch(e=>{console.error(e.message);process.exitCode=1;});
