import importlib.util, json, os, pathlib, stat, tempfile, unittest
spec=importlib.util.spec_from_file_location('prepare',pathlib.Path(__file__).with_name('prepare.py'))
module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module)
public_spec=importlib.util.spec_from_file_location('prepare_public',pathlib.Path(__file__).with_name('prepare-public.py'))
public_module=importlib.util.module_from_spec(public_spec);public_spec.loader.exec_module(public_module)
class PrepareTests(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory();self.root=pathlib.Path(self.temp.name);self.core=self.root/'core.env';self.core.write_text('TOKEN_SECRET='+('a'*96)+'\n');self.config=self.root/'config'
    def tearDown(self):
        for file in self.root.rglob('*'):
            if file.is_file() and not file.is_symlink():os.chmod(file,0o600)
        self.temp.cleanup()
    def prepare(self,**args):
        return module.prepare(self.config,self.core,args.get('host','192.168.100.68'),args.get('release','a'*12))
    def test_fresh_config_separates_secrets_and_keeps_every_provider_disabled(self):
        result=self.prepare();self.assertFalse(result['reusedSecrets'])
        platform=module.parse_env(self.config/'platform.env');portal=module.parse_env(self.config/'portal.env')
        for key in ['STRIPE_ENABLED','PADDLE_ENABLED','PHOTO_VERIFICATION_ENABLED','ID_VERIFICATION_ENABLED','REVENUECAT_ENABLED']:self.assertEqual(platform[key],'false')
        self.assertEqual(platform['TOKEN_SECRET'],'a'*96);self.assertNotIn('TOKEN_SECRET',portal)
        self.assertNotIn('DATABASE_URL',portal);self.assertEqual(len(platform['PLATFORM_BACKUP_KEY']),64)
        self.assertNotEqual(platform['BILLING_ENCRYPTION_KEY'],platform['PLATFORM_BACKUP_KEY'])
        if os.name!='nt':self.assertEqual(stat.S_IMODE(self.config.stat().st_mode),0o700)
    def test_repeated_release_does_not_rotate_keys(self):
        self.prepare();before=(self.config/'platform.env').read_bytes();result=self.prepare(release='b'*12)
        self.assertTrue(result['reusedSecrets']);self.assertEqual(before,(self.config/'platform.env').read_bytes())
        self.assertEqual(module.parse_env(self.config/'compose.env')['PLATFORM_RELEASE'],'b'*12)
    def test_partial_config_and_address_changes_fail_without_replacing_keys(self):
        self.prepare();before=(self.config/'platform.env').read_bytes()
        with self.assertRaises(ValueError):self.prepare(host='192.168.100.69')
        self.assertEqual(before,(self.config/'platform.env').read_bytes());os.chmod(self.config/'portal.env',0o600);(self.config/'portal.env').unlink()
        with self.assertRaises(ValueError):self.prepare()
    def test_public_address_and_weak_account_key_are_rejected(self):
        with self.assertRaises(ValueError):self.prepare(host='8.8.8.8')
        self.core.write_text('TOKEN_SECRET=short\n')
        with self.assertRaises(ValueError):self.prepare()
    def test_changed_account_signing_key_is_not_silently_applied(self):
        self.prepare();self.core.write_text('TOKEN_SECRET='+('b'*96)+'\n')
        with self.assertRaises(ValueError):self.prepare()
    def test_public_stage_enables_only_matching_provider_credentials(self):
        os.chmod(self.core,0o600)
        providers=self.root/'providers.env'
        providers.write_text('PAYSTACK_SECRET_KEY=sk_test_'+('a'*20)+'\n'
                             'PAYSTACK_WEBHOOK_SECRET=whsec_'+('b'*20)+'\n'
                             'FLUTTERWAVE_SECRET_KEY=FLWSECK_TEST-'+('c'*20)+'\n'
                             'FLUTTERWAVE_WEBHOOK_HASH='+('d'*64)+'\n')
        os.chmod(providers,0o600)
        result=public_module.prepare_public(self.root,'production','date.dexxabyte.com','billing.dexxabyte.com','a'*40)
        self.assertIn('PAYSTACK_SECRET_KEY',result['missingProviderFields'])
        self.assertIn('FLUTTERWAVE_SECRET_KEY',result['missingProviderFields'])
        platform=module.parse_env(self.root/'platform/platform.env')
        core=module.parse_env(self.root/'core-public.env')
        self.assertNotIn('PAYSTACK_SECRET_KEY',platform)
        self.assertNotIn('FLUTTERWAVE_SECRET_KEY',platform)
        self.assertEqual(platform['BILLING_ENVIRONMENT'],'LIVE')
        self.assertEqual(platform['CUTOVER_REQUIRE_ACTIVE'],'true')
        self.assertEqual(core['CORE_FINANCIAL_MODE'],'frozen')
        self.assertEqual(core['BILLING_MODE'],'off')
        public_module.prepare_public(self.root,'production','date.dexxabyte.com','billing.dexxabyte.com','b'*40)
        self.assertEqual(platform['PLATFORM_BACKUP_KEY'],module.parse_env(self.root/'platform/platform.env')['PLATFORM_BACKUP_KEY'])
        with self.assertRaises(ValueError):
            public_module.prepare_public(self.root,'sandbox','staging-date.dexxabyte.com','staging-billing.dexxabyte.com','b'*40)

    def test_public_stages_require_distinct_callback_secrets(self):
        for stage, mode in [('sandbox', 'test'), ('production', 'live')]:
            directory = self.root / stage
            directory.mkdir()
            core = directory / 'core.env'
            core.write_text('TOKEN_SECRET=' + 'a' * 96 + '\n')
            os.chmod(core, 0o600)
            providers = directory / 'providers.env'
            flutterwave_prefix = 'FLWSECK_TEST-' if mode == 'test' else 'FLWSECK-'
            providers.write_text(
                'PAYSTACK_SECRET_KEY=sk_' + mode + '_' + 'a' * 20 + '\n'
                'PAYSTACK_WEBHOOK_SECRET=whsec_' + 'b' * 20 + '\n'
                'FLUTTERWAVE_SECRET_KEY=' + flutterwave_prefix + 'c' * 20 + '\n'
                'FLUTTERWAVE_WEBHOOK_HASH=' + 'd' * 64 + '\n'
            )
            os.chmod(providers, 0o600)

        production = self.root / 'production'
        args = (production, 'production', 'date.dexxabyte.com', 'billing.dexxabyte.com', 'a' * 40)
        result = public_module.prepare_public(*args)
        self.assertIn('PAYSTACK_WEBHOOK_SECRET', result['missingProviderFields'])
        self.assertIn('FLUTTERWAVE_WEBHOOK_HASH', result['missingProviderFields'])
        runtime_file = production / 'platform' / 'platform.env'
        runtime = module.parse_env(runtime_file)
        self.assertNotIn('PAYSTACK_SECRET_KEY', runtime)
        self.assertEqual(runtime['FLUTTERWAVE_ENABLED'], 'false')

        providers = production / 'providers.env'
        providers.write_text(providers.read_text().replace('b' * 20, 'e' * 20).replace('d' * 64, 'f' * 64))
        result = public_module.prepare_public(*args)
        self.assertNotIn('PAYSTACK_WEBHOOK_SECRET', result['missingProviderFields'])
        self.assertNotIn('FLUTTERWAVE_WEBHOOK_HASH', result['missingProviderFields'])
        runtime = module.parse_env(runtime_file)
        self.assertIn('PAYSTACK_SECRET_KEY', runtime)
        self.assertEqual(runtime['FLUTTERWAVE_ENABLED'], 'true')
if __name__=='__main__':unittest.main()
