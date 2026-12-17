import type {NextConfig} from 'next';
const config:NextConfig={experimental:{cpus:2},output:'standalone',poweredByHeader:false,reactStrictMode:true,turbopack:{root:process.cwd()},async headers(){return [{source:'/(.*)',headers:[
  {key:'X-Content-Type-Options',value:'nosniff'},{key:'Referrer-Policy',value:'no-referrer'},
  {key:'X-Frame-Options',value:'DENY'},{key:'Permissions-Policy',value:'camera=(self), microphone=(), geolocation=()'},
  {key:'Cache-Control',value:'no-store'},
] }];}};
export default config;
