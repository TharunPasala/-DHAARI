'use strict';
const crypto=require('node:crypto');
const fs=require('node:fs');
const path=require('node:path');

const MAX_DOCUMENT_BYTES=10*1024*1024;
const TYPES={
  'application/pdf':b=>b.subarray(0,5).toString()==='%PDF-',
  'image/jpeg':b=>b[0]===0xff&&b[1]===0xd8&&b[2]===0xff,
  'image/png':b=>b.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))
};
function keyFor(directory){
  const configured=process.env.DHAARI_DOCUMENT_ENCRYPTION_KEY;
  if(configured){if(!/^[a-f0-9]{64}$/i.test(configured))throw new Error('DHAARI_DOCUMENT_ENCRYPTION_KEY must be 64 hex characters.');return Buffer.from(configured,'hex');}
  fs.mkdirSync(directory,{recursive:true});
  const keyPath=path.join(directory,'.document-key');
  try{const key=fs.readFileSync(keyPath);if(key.length!==32)throw new Error('Invalid private document key file.');return key;}
  catch(e){if(e.code!=='ENOENT')throw e;const key=crypto.randomBytes(32);try{const fd=fs.openSync(keyPath,'wx',0o600);fs.writeFileSync(fd,key);fs.closeSync(fd);}catch(err){if(err.code!=='EEXIST')throw err;return fs.readFileSync(keyPath);}return key;}
}
function decodeDocument({mimeType,base64Data}){
  if(!Object.hasOwn(TYPES,mimeType))throw Object.assign(new Error('Only PDF, JPEG, and PNG documents are accepted.'),{status:422});
  if(typeof base64Data!=='string'||base64Data.length>Math.ceil(MAX_DOCUMENT_BYTES*4/3)+8)throw Object.assign(new Error('Document exceeds the 10 MB limit or is invalid.'),{status:413});
  const data=Buffer.from(base64Data,'base64');
  if(!data.length||data.length>MAX_DOCUMENT_BYTES||!TYPES[mimeType](data))throw Object.assign(new Error('Document content does not match the declared file type or exceeds 10 MB.'),{status:422});
  return data;
}
function encrypt(data,key){const nonce=crypto.randomBytes(12),cipher=crypto.createCipheriv('aes-256-gcm',key,nonce),encrypted=Buffer.concat([cipher.update(data),cipher.final()]);return Buffer.concat([Buffer.from('DHD1'),nonce,cipher.getAuthTag(),encrypted]);}
function decrypt(blob,key){if(blob.subarray(0,4).toString()!=='DHD1')throw new Error('Stored document format is invalid.');const nonce=blob.subarray(4,16),tag=blob.subarray(16,32),cipher=crypto.createDecipheriv('aes-256-gcm',key,nonce);cipher.setAuthTag(tag);return Buffer.concat([cipher.update(blob.subarray(32)),cipher.final()]);}
function encryptSensitiveString(directory,value){const plain=Buffer.from(String(value||''),'utf8');return encrypt(plain,keyFor(directory)).toString('base64');}
function storeDocument(directory,raw){const data=decodeDocument(raw);fs.mkdirSync(directory,{recursive:true});const storageName=`${crypto.randomUUID()}.enc`,full=path.join(directory,storageName),dataKey=crypto.randomBytes(32),masterKey=keyFor(directory);fs.writeFileSync(full,encrypt(data,dataKey),{flag:'wx',mode:0o600});return{storageName,wrappedKey:encrypt(dataKey,masterKey).toString('base64'),sizeBytes:data.length,sha256:crypto.createHash('sha256').update(data).digest('hex')};}
function readDocument(directory,storageName,wrappedKey){if(!/^[a-f0-9-]{36}\.enc$/i.test(storageName)||!wrappedKey)throw new Error('Document reference is invalid or has been cryptographically deleted.');const dataKey=decrypt(Buffer.from(wrappedKey,'base64'),keyFor(directory));return decrypt(fs.readFileSync(path.join(directory,storageName)),dataKey);}
function deleteDocument(directory,storageName){if(!/^[a-f0-9-]{36}\.enc$/i.test(storageName))return false;try{fs.unlinkSync(path.join(directory,storageName));return true;}catch(e){if(e.code==='ENOENT')return false;throw e;}}
module.exports={MAX_DOCUMENT_BYTES,decodeDocument,storeDocument,readDocument,deleteDocument,encryptSensitiveString};
