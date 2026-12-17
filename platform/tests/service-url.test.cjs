const {trustedServiceUrl}=require('../dist/service-url');
afterEach(()=>delete process.env.INTERNAL_HTTP_SERVICE_HOSTS);
test('private Docker service HTTP is disabled by default',()=>{
 expect(()=>trustedServiceUrl('http://auth:4101/internal/session')).toThrow();
 expect(()=>trustedServiceUrl('http://public.example.test')).toThrow();
 expect(trustedServiceUrl('http://127.0.0.1:4101/internal/session').hostname).toBe('127.0.0.1');
});
test('explicit private service hosts cannot expand to public names, IPs or credential URLs',()=>{
 process.env.INTERNAL_HTTP_SERVICE_HOSTS='auth,profiles,public.example.test,8.8.8.8';
 expect(trustedServiceUrl('http://auth:4101/internal/session').hostname).toBe('auth');
 for(const value of ['http://auth.evil.test','http://public.example.test','http://8.8.8.8','http://user:password@auth','http://auth/#secret'])expect(()=>trustedServiceUrl(value)).toThrow();
});
