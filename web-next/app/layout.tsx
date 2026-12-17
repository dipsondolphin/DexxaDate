import type {Metadata} from 'next';
import './style.css';
export const metadata:Metadata={title:'Your space · DexxaDate',description:'Thoughtful connections. Trust at every step.',robots:{index:false,follow:false}};
export default function Layout({children}:{children:React.ReactNode}){return <html lang="en"><body>{children}</body></html>;}
