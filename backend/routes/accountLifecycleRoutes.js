const express=require('express');
const identities=require('../services/accountIdentityService');
const dormant=require('../services/dormancyService');
const {authenticate,requireAdmin}=require('../middleware/auth');
const {handler}=require('./playerRoutes');
const router=express.Router();
router.get('/admin/links',requireAdmin,handler(()=>identities.list()));
router.post('/admin/links/:id',requireAdmin,handler(req=>identities.review(req.params.id,req.body,req.user)));
router.get('/admin/inactivity',requireAdmin,handler(()=>dormant.preview()));
router.put('/admin/inactivity',requireAdmin,handler(req=>dormant.grace(req.body.grace_days)));
router.use(authenticate,(req,res,next)=>{
  if(!['referee','player'].includes(req.user.role)||req.user.playerMustChangePassword||req.user.refereeMustChangePassword)
    return res.status(403).json({success:false,message:'请使用已完成密码设置的球员或裁判账号'});
  next();
});
router.get('/me',handler(req=>identities.identities(req.user)));
router.post('/student-id',handler(req=>identities.rename(req.user,req.body)));
router.post('/requests',handler(req=>identities.request(req.user,req.body)));
router.post('/switch',handler(req=>identities.switchIdentity(req.user,req.body.id)));
module.exports=router;
