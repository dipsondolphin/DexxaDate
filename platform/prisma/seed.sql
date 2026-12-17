BEGIN;
INSERT INTO products (sku, kind, units, credit_kind, interval_months) VALUES
 ('premium_monthly','SUBSCRIPTION',1,NULL,1),
 ('premium_quarterly','SUBSCRIPTION',1,NULL,3),
 ('premium_annual','SUBSCRIPTION',1,NULL,12),
 ('boost_1','CONSUMABLE',1,'BOOST',NULL),
 ('boost_5','CONSUMABLE',5,'BOOST',NULL),
 ('super_like_5','CONSUMABLE',5,'SUPER_LIKE',NULL),
 ('super_like_15','CONSUMABLE',15,'SUPER_LIKE',NULL),
 ('gift_rose','CONSUMABLE',1,'GIFT_ROSE',NULL),
 ('gift_diamond','CONSUMABLE',1,'GIFT_DIAMOND',NULL)
ON CONFLICT (sku) DO NOTHING;

INSERT INTO payment_routes (id,country,currency,method,source,priority)
SELECT gen_random_uuid(),'NG','NGN',method,source::"PurchaseSource",priority
FROM (VALUES ('card','WEB_PAYSTACK',1),('card','WEB_FLUTTERWAVE',2),
 ('bank_transfer','WEB_PAYSTACK',1),('ussd','WEB_PAYSTACK',1),
 ('virtual_account','WEB_PAYSTACK',1)) AS r(method,source,priority)
ON CONFLICT DO NOTHING;

INSERT INTO verification_routing_rules (id,country,check_type,priority,provider) VALUES
 (gen_random_uuid(),'NG','ID_DOCUMENT',1,'DOJAH'),
 (gen_random_uuid(),'NG','ID_DOCUMENT',2,'SMILE_ID')
ON CONFLICT DO NOTHING;

INSERT INTO verification_trigger_rules (id,trigger,tier,required) VALUES
 (gen_random_uuid(),'SIGNUP','CONTACT',true),
 (gen_random_uuid(),'PROFILE_COMPLETE','PHOTO',false),
 (gen_random_uuid(),'BADGE_REQUEST','IDENTITY',false),
 (gen_random_uuid(),'PAYOUT_REQUEST','IDENTITY',true),
 (gen_random_uuid(),'RISK_FLAG','IDENTITY',true)
ON CONFLICT DO NOTHING;

INSERT INTO platform_features (key) VALUES ('paddle_billing'),('stripe_billing')
ON CONFLICT (key) DO NOTHING;
COMMIT;
