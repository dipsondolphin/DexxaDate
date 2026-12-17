import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {randomUUID} from 'node:crypto';
import {resolve} from 'node:path';
import {fingerprintSelect,snapshotPrefix} from './backup-sql.mjs';
const require=createRequire(resolve('package.json')),{PrismaClient}=require('@prisma/client');
if(!process.env.PRICING_TEST_DATABASE_URL)throw Error('Disposable test database required');
const db=new PrismaClient({datasourceUrl:process.env.PRICING_TEST_DATABASE_URL});
test('snapshot/table identifiers cannot inject SQL',()=>{
 assert.throws(()=>snapshotPrefix("';DROP TABLE products;"));assert.throws(()=>fingerprintSelect(['products;DROP TABLE products']));
});
test('table fingerprints are deterministic and detect changed database rows',async()=>{
 try{
  const sql=fingerprintSelect(['products']),first=await db.$queryRawUnsafe(sql),repeat=await db.$queryRawUnsafe(sql);assert.deepEqual(first,repeat);
  const sku='backup_qa_'+randomUUID();await db.product.create({data:{sku,kind:'CONSUMABLE',units:1,creditKind:'BOOST'}});
  const changed=await db.$queryRawUnsafe(sql);assert.notDeepEqual(changed,first);
  await db.product.delete({where:{sku}});assert.deepEqual(await db.$queryRawUnsafe(sql),first);
 }finally{await db.$disconnect();}
});
