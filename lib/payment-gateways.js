'use strict';
function gatewayStatus(env=process.env){
 const configured=!!(env.RAZORPAY_KEY_ID&&env.RAZORPAY_KEY_SECRET&&env.RAZORPAY_WEBHOOK_SECRET);
 return {mode:env.DHAARI_PAYMENT_MODE==='razorpay'&&configured?'razorpay_configured_pending_checkout_and_webhook':'sandbox_demo',configured,canCollectRealPayments:false,message:configured?'Credentials exist, but real collection is disabled until checkout and signature-verified webhook handling are implemented and tested.':'Sandbox/demo only. Real payment collection is unavailable.'};
}
module.exports={gatewayStatus};
