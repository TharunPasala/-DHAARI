'use strict';
const crypto=require('crypto');
const now=()=>new Date().toISOString();
const id=p=>`${p}-${crypto.randomBytes(5).toString('hex').toUpperCase()}`;
const planRow=r=>({...r,priceInr:r.price_inr,billingPeriod:r.billing_period,customerCategory:r.customer_category,limits:JSON.parse(r.limits_json),features:JSON.parse(r.features_json),active:!!r.active});
function expireSubscriptions(db){db.prepare("UPDATE organisation_subscriptions SET status='Expired',updated_at=? WHERE status='Active' AND expires_at IS NOT NULL AND expires_at<=?").run(now(),now());}
function isOrgAdmin(user){return user.role==='admin'||(!!user.org_id&&user.org_admin===1&&['employer','ngo','school'].includes(user.role));}
function listPlans(db,category){
 const rows=category?db.prepare('SELECT * FROM billing_plans WHERE active=1 AND customer_category IN (?,?) ORDER BY price_inr').all(category,category==='school'?'institution':category):db.prepare('SELECT * FROM billing_plans WHERE active=1 ORDER BY customer_category,price_inr').all();
 return rows.map(planRow);
}
function billingSummary(db,orgId){
 expireSubscriptions(db);
 const s=db.prepare(`SELECT s.*,p.name plan_name,p.price_inr,p.billing_period,p.limits_json,p.features_json FROM organisation_subscriptions s JOIN billing_plans p ON p.id=s.plan_id WHERE s.org_id=? AND s.status IN ('Active','Pending','Past Due') ORDER BY CASE s.status WHEN 'Active' THEN 0 WHEN 'Pending' THEN 1 ELSE 2 END,s.created_at DESC LIMIT 1`).get(orgId);
 const currentSubscription=s?{id:s.id,planId:s.plan_id,planName:s.plan_name,priceInr:s.price_inr,billingPeriod:s.billing_period,limits:JSON.parse(s.limits_json),features:JSON.parse(s.features_json),status:s.status,startsAt:s.starts_at,expiresAt:s.expires_at,autoRenew:!!s.auto_renew}:null;
 const transactions=db.prepare('SELECT id,kind,status,amount_inr,currency,commission_inr,description,created_at,updated_at FROM transactions WHERE org_id=? ORDER BY created_at DESC LIMIT 100').all(orgId);
 const invoices=db.prepare('SELECT * FROM invoices WHERE org_id=? ORDER BY issued_at DESC LIMIT 100').all(orgId);
 const apiUsage=db.prepare("SELECT COUNT(*) count FROM api_logs l JOIN api_clients c ON c.id=l.client_id WHERE c.org_id=? AND l.created_at>=datetime('now','start of month')").get(orgId).count;
 return {currentSubscription,plans:listPlans(db),transactions,invoices,apiUsage};
}
function beginSubscription(db,audit,user,input){
 if(!user.org_id||!isOrgAdmin(user))throw Object.assign(new Error('Only an organisation administrator can manage billing.'),{status:403});
 const org=db.prepare('SELECT * FROM organisations WHERE id=?').get(user.org_id);
 if(!org||org.verification_status!=='Verified')throw Object.assign(new Error('Organisation verification is required before subscribing.'),{status:403});
 const plan=db.prepare('SELECT * FROM billing_plans WHERE id=? AND active=1').get(String(input.planId||''));
 if(!plan)throw Object.assign(new Error('Plan not found.'),{status:404});
 if(!(org.type==='school'?['school','institution']:[org.type]).includes(plan.customer_category))throw Object.assign(new Error('Plan is unavailable to this organisation category.'),{status:422});
 const ts=now(),subId=id('SUB'),txnId=id('TXN'),invId=id('INV'),invoiceNumber='DHA-'+new Date().getUTCFullYear()+'-'+crypto.randomBytes(4).toString('hex').toUpperCase();
 db.exec('BEGIN IMMEDIATE');
 try{
  db.prepare("INSERT INTO organisation_subscriptions(id,org_id,plan_id,status,created_at,updated_at) VALUES(?,?,?,'Pending',?,?)").run(subId,user.org_id,plan.id,ts,ts);
  db.prepare("INSERT INTO transactions(id,org_id,subscription_id,kind,status,amount_inr,gateway,description,metadata_json,created_at,updated_at) VALUES(?,?,?,'subscription','Pending',?,'demo',?,?,?,?)").run(txnId,user.org_id,subId,plan.price_inr,plan.name+' subscription',JSON.stringify({planId:plan.id,billingPeriod:plan.billing_period}),ts,ts);
  db.prepare("INSERT INTO invoices(id,transaction_id,org_id,invoice_number,amount_inr,status,issued_at) VALUES(?,?,?,?,?,'Pending',?)").run(invId,txnId,user.org_id,invoiceNumber,plan.price_inr,ts);
  audit(user.id,user.role,'BILLING_SUBSCRIPTION_STARTED','subscription',subId,`Plan=${plan.id}; transaction=${txnId}; demo pending`);
  db.exec('COMMIT');
 }catch(e){db.exec('ROLLBACK');throw e;}
 return {transaction:db.prepare('SELECT id,kind,status,amount_inr,currency,description,created_at FROM transactions WHERE id=?').get(txnId),subscriptionId:subId,paymentMode:'sandbox_demo',message:'Demo mode: no payment was collected. A verified provider checkout and webhook are required for real payments.'};
}
function createMarketplaceOrder(db,audit,user,input){
 if(user.role!=='student'||!user.student_id)throw Object.assign(new Error('A student account is required.'),{status:403});
 const educator=db.prepare("SELECT id,role,verification_status FROM users WHERE id=?").get(String(input.educatorUserId||''));
 if(!educator||educator.role!=='faculty'||educator.verification_status!=='Verified')throw Object.assign(new Error('Educator must be verified.'),{status:422});
 const title=String(input.resourceTitle||'').trim().slice(0,140),amount=Number(input.amountInr);
 if(!title||!Number.isSafeInteger(amount)||amount<=0)throw Object.assign(new Error('Resource title and positive integer price are required.'),{status:422});
 const raw=Number(process.env.DHAARI_MARKETPLACE_COMMISSION_BPS),bps=Number.isFinite(raw)?Math.min(10000,Math.max(0,Math.floor(raw))):1000,commission=Math.floor(amount*bps/10000),payout=amount-commission;
 const ts=now(),txnId=id('TXN'),orderId=id('ORD');
 db.exec('BEGIN IMMEDIATE');
 try{
  db.prepare("INSERT INTO transactions(id,student_user_id,educator_user_id,kind,status,amount_inr,commission_inr,educator_payout_inr,gateway,description,metadata_json,created_at,updated_at) VALUES(?,?,?,'marketplace','Pending',?,?,?,'demo',?,?,?,?)").run(txnId,user.id,educator.id,amount,commission,payout,'Optional learning resource: '+title,JSON.stringify({studentId:user.student_id,commissionBps:bps}),ts,ts);
  db.prepare("INSERT INTO marketplace_orders(id,transaction_id,resource_title,status,created_at) VALUES(?,?,?,'Created',?)").run(orderId,txnId,title,ts);
  db.prepare("INSERT INTO marketplace_payouts(id,transaction_id,educator_user_id,amount_inr,status,created_at,updated_at) VALUES(?,?,?,?,'Pending',?,?)").run(id('PAY'),txnId,educator.id,payout,ts,ts);
  audit(user.id,user.role,'MARKETPLACE_ORDER_CREATED','marketplace_order',orderId,'Demo payment pending');
  db.exec('COMMIT');
 }catch(e){db.exec('ROLLBACK');throw e;}
 return {order:db.prepare('SELECT * FROM marketplace_orders WHERE id=?').get(orderId),transaction:db.prepare('SELECT id,status,amount_inr,commission_inr,educator_payout_inr FROM transactions WHERE id=?').get(txnId),paymentMode:'sandbox_demo',message:'Demo mode: no payment was collected.'};
}
function listMarketplaceOrders(db,user){
 const where=user.role==='admin'?'1=1':user.role==='student'?'t.student_user_id=?':'t.educator_user_id=?';
 const args=user.role==='admin'?[]:[user.id];
 return db.prepare(`SELECT o.*,t.status payment_status,t.amount_inr,t.commission_inr,t.educator_payout_inr,p.status payout_status,p.provider_reference FROM marketplace_orders o JOIN transactions t ON t.id=o.transaction_id LEFT JOIN marketplace_payouts p ON p.transaction_id=t.id WHERE ${where} ORDER BY o.created_at DESC`).all(...args);
}
function decideDemoPayment(db,audit,user,input){
 if(user.role!=='admin')throw Object.assign(new Error('Administrator access required.'),{status:403});
 if(process.env.DHAARI_PAYMENT_MODE!=='sandbox')throw Object.assign(new Error('Sandbox settlement is disabled.'),{status:409});
 const txn=db.prepare('SELECT * FROM transactions WHERE id=?').get(String(input.transactionId||''));
 if(!txn)throw Object.assign(new Error('Transaction not found.'),{status:404});
 if(txn.status!=='Pending'||!['Successful','Failed'].includes(input.status))throw Object.assign(new Error('Only pending transactions can be settled as Successful or Failed.'),{status:409});
 const ts=now();db.exec('BEGIN IMMEDIATE');
 try{
  db.prepare('UPDATE transactions SET status=?,updated_at=? WHERE id=?').run(input.status,ts,txn.id);
  if(txn.kind==='subscription'){
   const sub=db.prepare('SELECT * FROM organisation_subscriptions WHERE id=?').get(txn.subscription_id);
   if(input.status==='Successful'){
    const plan=db.prepare('SELECT * FROM billing_plans WHERE id=?').get(sub.plan_id),expiry=new Date(ts);
    if(plan.billing_period==='year')expiry.setUTCFullYear(expiry.getUTCFullYear()+1);else expiry.setUTCMonth(expiry.getUTCMonth()+1);
    db.prepare("UPDATE organisation_subscriptions SET status='Active',starts_at=?,expires_at=?,updated_at=? WHERE id=?").run(ts,expiry.toISOString(),ts,sub.id);
    db.prepare("UPDATE organisation_subscriptions SET status='Cancelled',updated_at=? WHERE org_id=? AND id<>? AND status IN ('Active','Pending','Past Due')").run(ts,txn.org_id,sub.id);
    db.prepare("UPDATE invoices SET status='Paid' WHERE transaction_id=?").run(txn.id);
    db.prepare('UPDATE organisations SET subscription_tier=? WHERE id=?').run(plan.id,txn.org_id);
   }else{db.prepare("UPDATE organisation_subscriptions SET status='Past Due',updated_at=? WHERE id=?").run(ts,sub.id);db.prepare("UPDATE invoices SET status='Void' WHERE transaction_id=?").run(txn.id);}
  }else{
   db.prepare('UPDATE marketplace_orders SET status=? WHERE transaction_id=?').run(input.status==='Successful'?'Paid':'Cancelled',txn.id);
   db.prepare("UPDATE marketplace_payouts SET status=?,updated_at=? WHERE transaction_id=?").run(input.status==='Successful'?'Processing':'Failed',ts,txn.id);
  }
  audit(user.id,user.role,'BILLING_DEMO_PAYMENT_UPDATED','transaction',txn.id,'Status='+input.status);
  db.exec('COMMIT');
 }catch(e){db.exec('ROLLBACK');throw e;}
 return {ok:true,transaction:db.prepare('SELECT id,status,amount_inr,updated_at FROM transactions WHERE id=?').get(txn.id)};
}
function markPayoutPaid(db,audit,user,input){
 if(user.role!=='admin')throw Object.assign(new Error('Administrator access required.'),{status:403});
 const p=db.prepare('SELECT * FROM marketplace_payouts WHERE id=?').get(String(input.payoutId||''));
 if(!p)throw Object.assign(new Error('Payout not found.'),{status:404});
 if(p.status!=='Processing')throw Object.assign(new Error('Only settled marketplace payments can be marked paid.'),{status:409});
 const ts=now();db.prepare("UPDATE marketplace_payouts SET status='Paid',provider_reference=?,updated_at=? WHERE id=?").run(String(input.providerReference||'').slice(0,120)||null,ts,p.id);
 audit(user.id,user.role,'MARKETPLACE_PAYOUT_RECORDED','marketplace_payout',p.id,'External transfer recorded; not executed by DHAARI');
 return {ok:true,payout:db.prepare('SELECT * FROM marketplace_payouts WHERE id=?').get(p.id)};
}
function updateRefund(db,audit,user,input){
 if(user.role!=='admin')throw Object.assign(new Error('Administrator access required.'),{status:403});
 if(!['Refund Pending','Refunded'].includes(input.status))throw Object.assign(new Error('Invalid refund status.'),{status:422});
 const t=db.prepare("SELECT * FROM transactions WHERE id=? AND status IN ('Successful','Refund Pending')").get(String(input.transactionId||''));
 if(!t)throw Object.assign(new Error('Successful or refund pending transaction not found.'),{status:404});
 const payout=db.prepare('SELECT status FROM marketplace_payouts WHERE transaction_id=?').get(t.id);
 if(input.status==='Refunded'&&payout?.status==='Paid')throw Object.assign(new Error('Completed educator payout requires reconciliation first.'),{status:409});
 const ts=now();db.exec('BEGIN IMMEDIATE');
 try{
  db.prepare('UPDATE transactions SET status=?,updated_at=? WHERE id=?').run(input.status,ts,t.id);
  db.prepare('UPDATE invoices SET status=? WHERE transaction_id=?').run(input.status==='Refunded'?'Refunded':'Pending',t.id);
  if(t.kind==='marketplace'&&input.status==='Refunded'){db.prepare("UPDATE marketplace_orders SET status='Refunded' WHERE transaction_id=?").run(t.id);db.prepare("UPDATE marketplace_payouts SET status='Failed',updated_at=? WHERE transaction_id=? AND status<>'Paid'").run(ts,t.id);}
  audit(user.id,user.role,'BILLING_REFUND_STATUS_UPDATED','transaction',t.id,'Provider refund state must be reconciled externally');
  db.exec('COMMIT');
 }catch(e){db.exec('ROLLBACK');throw e;}
 return {ok:true,transaction:db.prepare('SELECT id,status,amount_inr FROM transactions WHERE id=?').get(t.id)};
}
function validatePlanInput(x){
 x=x||{};
 if(!x.id||!x.name||!['employer','ngo','school','institution'].includes(x.customerCategory)||!Number.isSafeInteger(Number(x.priceInr))||Number(x.priceInr)<0)throw Object.assign(new Error('Plan id, name, valid category, and non-negative integer price are required.'),{status:422});
 return {id:String(x.id).slice(0,60),name:String(x.name).slice(0,100),customerCategory:x.customerCategory,priceInr:Number(x.priceInr),billingPeriod:x.billingPeriod==='year'?'year':'month',limits:x.limits&&typeof x.limits==='object'?x.limits:{},features:Array.isArray(x.features)?x.features.map(String):[],active:x.active!==false};
}
function configurePlan(db,audit,user,input){
 if(user.role!=='admin')throw Object.assign(new Error('Administrator access required.'),{status:403});
 const x=validatePlanInput(input);
 db.prepare(`INSERT INTO billing_plans(id,name,customer_category,price_inr,billing_period,limits_json,features_json,active,updated_at) VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name,customer_category=excluded.customer_category,price_inr=excluded.price_inr,billing_period=excluded.billing_period,limits_json=excluded.limits_json,features_json=excluded.features_json,active=excluded.active,updated_at=excluded.updated_at`)
  .run(x.id,x.name,x.customerCategory,x.priceInr,x.billingPeriod,JSON.stringify(x.limits),JSON.stringify(x.features),x.active?1:0,now());
 audit(user.id,user.admin_level||user.role,'BILLING_PLAN_CONFIGURED','billing_plan',x.id,`Price=${x.priceInr}; period=${x.billingPeriod}; active=${x.active}`);
 return {ok:true,plans:listPlans(db)};
}
function adminRevenue(db){
 expireSubscriptions(db);
 const amount=sql=>db.prepare(sql).get().total||0,count=sql=>db.prepare(sql).get().count||0,received="status IN ('Successful','Refund Pending')";
 const revenueBy=types=>db.prepare(`SELECT COALESCE(SUM(t.amount_inr),0) total FROM transactions t JOIN organisations o ON o.id=t.org_id WHERE t.kind='subscription' AND t.${received} AND o.type IN (${types.map(()=>'?').join(',')})`).get(...types).total||0;
 const orgRevenue=db.prepare(`SELECT COALESCE(SUM(amount_inr),0) total FROM transactions WHERE kind='subscription' AND ${received}`).get().total||0;
 const commission=amount(`SELECT COALESCE(SUM(commission_inr),0) total FROM transactions WHERE kind='marketplace' AND ${received}`);
 return {actualReceivedInr:orgRevenue+commission,organisationalRevenueInr:orgRevenue,byCategory:{employer:revenueBy(['employer']),ngo:revenueBy(['ngo']),institutional:revenueBy(['school','institution'])},employerSubscriptionRevenueInr:revenueBy(['employer']),ngoSubscriptionRevenueInr:revenueBy(['ngo']),institutionalSubscriptionRevenueInr:revenueBy(['school','institution']),marketplaceCommissionRevenueInr:commission,pendingPaymentsInr:amount("SELECT COALESCE(SUM(amount_inr),0) total FROM transactions WHERE status IN ('Created','Pending')"),pendingRefundsInr:amount("SELECT COALESCE(SUM(amount_inr),0) total FROM transactions WHERE status='Refund Pending'"),projectedRecurringInr:db.prepare("SELECT COALESCE(SUM(p.price_inr),0) total FROM organisation_subscriptions s JOIN billing_plans p ON p.id=s.plan_id WHERE s.status='Active'").get().total||0,successfulPayments:count("SELECT COUNT(*) count FROM transactions WHERE status='Successful'"),failedPayments:count("SELECT COUNT(*) count FROM transactions WHERE status='Failed'"),refundsInr:amount("SELECT COALESCE(SUM(amount_inr),0) total FROM transactions WHERE status='Refunded'"),activeSubscriptions:count("SELECT COUNT(*) count FROM organisation_subscriptions WHERE status='Active'"),expiredSubscriptions:count("SELECT COUNT(*) count FROM organisation_subscriptions WHERE status='Expired'")};
}
module.exports={validatePlanInput,configurePlan,isOrgAdmin,listPlans,billingSummary,beginSubscription,createMarketplaceOrder,listMarketplaceOrders,decideDemoPayment,markPayoutPaid,updateRefund,adminRevenue};
