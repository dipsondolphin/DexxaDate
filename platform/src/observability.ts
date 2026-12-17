import { Controller, Get, Injectable, ServiceUnavailableException } from '@nestjs/common';
import { Request,Response,NextFunction } from 'express';
import { randomUUID } from 'node:crypto';
import { Database } from './database';
@Injectable()
export class Observability {
  private counts=new Map<string,{requests:number;errors:number;durationMs:number;over1s:number}>();
  middleware=(req:Request,res:Response,next:NextFunction)=>{
    const started=performance.now(),id=randomUUID();res.setHeader('X-Request-ID',id);
    res.once('finish',()=>{
      const route=String(req.route?.path??'unmatched').slice(0,150),key=req.method+' '+route;
      const counter=this.counts.get(key)??{requests:0,errors:0,durationMs:0,over1s:0},durationMs=Math.round(performance.now()-started);
      counter.requests++;counter.errors+=res.statusCode>=500?1:0;counter.durationMs+=durationMs;counter.over1s+=durationMs>1000?1:0;
      if(this.counts.size<100||this.counts.has(key))this.counts.set(key,counter);
      if(process.env.PLATFORM_ACCESS_LOGS==='true')console.log(JSON.stringify({event:'http.request',requestId:id,method:req.method,route,status:res.statusCode,durationMs}));
    });next();
  };
  snapshot(){return {scope:'this-process',routes:[...this.counts].map(([route,c])=>({route,...c,meanDurationMs:c.requests?Math.round(c.durationMs/c.requests):0}))};}
}
@Controller('health')
export class HealthController {
  constructor(private db:Database){}
  @Get() alive(){return {status:'ok'};}
  @Get('ready') async ready(){try{await this.db.$queryRaw`SELECT 1`;return {status:'ready'};}catch{throw new ServiceUnavailableException('Service is not ready');}}
}
