BEGIN;
DO $$
DECLARE member uuid := gen_random_uuid();
BEGIN
 IF (SELECT COUNT(*) FROM products WHERE sku IN ('premium_monthly','premium_quarterly','premium_annual','boost_1','boost_5','super_like_5','super_like_15','gift_rose','gift_diamond')) <> 9
 THEN RAISE EXCEPTION 'Missing seeded product'; END IF;
 INSERT INTO entitlements(id,member_id,sku,environment,source,state)
 VALUES(gen_random_uuid(),member,'premium_monthly','SANDBOX','WEB_PAYSTACK','ACTIVE');
 BEGIN
  INSERT INTO entitlements(id,member_id,sku,environment,source,state)
  VALUES(gen_random_uuid(),member,'premium_annual','SANDBOX','APPLE','PENDING');
  RAISE EXCEPTION 'Duplicate subscription reservation accepted';
 EXCEPTION WHEN unique_violation THEN NULL;
 END;
 BEGIN
  INSERT INTO channel_fee_config(id,channel,country,program,fee_rate,effective_from)
  VALUES(gen_random_uuid(),'IOS','NG','qa',1,now());
  RAISE EXCEPTION 'Invalid fee accepted';
 EXCEPTION WHEN check_violation THEN NULL;
 END;
 INSERT INTO audit_log(service,action,target_type,target_id,request_id) VALUES ('qa','read','member',member,gen_random_uuid());
 BEGIN
  DELETE FROM audit_log WHERE target_id = member;
  RAISE EXCEPTION 'Audit deletion accepted';
 EXCEPTION WHEN SQLSTATE '55000' THEN NULL;
 END;
END
$$;
DO $$
DECLARE price_id uuid := gen_random_uuid();
        first_order uuid := gen_random_uuid();
        second_order uuid := gen_random_uuid();
        reference text := gen_random_uuid()::text;
BEGIN
 INSERT INTO price_catalog(id,sku,channel,country,currency,amount_minor,effective_from)
 VALUES(price_id,'boost_1','WEB','ZZ','USD',100,'2100-01-01');
 BEGIN
  INSERT INTO price_catalog(id,sku,channel,country,currency,amount_minor,effective_from)
  VALUES(gen_random_uuid(),'boost_1','WEB','ZZ','USD',120,'2100-01-02');
  RAISE EXCEPTION 'Overlapping prices accepted';
 EXCEPTION WHEN exclusion_violation THEN NULL;
 END;
 INSERT INTO payment_orders(id,member_id,environment,request_key,price_id,amount_minor,currency)
 VALUES(first_order,gen_random_uuid(),'SANDBOX','qa',price_id,100,'USD'),
       (second_order,gen_random_uuid(),'SANDBOX','qa',price_id,100,'USD');
 INSERT INTO payment_attempts(id,order_id,environment,source,provider_reference,idempotency_key,updated_at)
 VALUES(gen_random_uuid(),first_order,'SANDBOX','WEB_PAYSTACK',reference,gen_random_uuid()::text,now());
 BEGIN
  INSERT INTO payment_attempts(id,order_id,environment,source,provider_reference,idempotency_key,updated_at)
  VALUES(gen_random_uuid(),second_order,'SANDBOX','WEB_PAYSTACK',reference,gen_random_uuid()::text,now());
  RAISE EXCEPTION 'Duplicate provider transaction accepted';
 EXCEPTION WHEN unique_violation THEN NULL;
 END;
END
$$;
ROLLBACK;
