import { Injectable,OnModuleDestroy } from '@nestjs/common';
import { RekognitionClient, CreateFaceLivenessSessionCommand, GetFaceLivenessSessionResultsCommand,
  CompareFacesCommand, DetectFacesCommand, SearchFacesByImageCommand, IndexFacesCommand, DeleteFacesCommand } from '@aws-sdk/client-rekognition';
import { S3Client, GetBucketEncryptionCommand, GetPublicAccessBlockCommand, GetBucketVersioningCommand, GetBucketLifecycleConfigurationCommand, DeleteObjectCommand, GetObjectCommand } from '@aws-sdk/client-s3';
import sharp from 'sharp';

@Injectable()
export class AwsFaceVerification implements OnModuleDestroy {
  private region=process.env.TRUST_AWS_REGION??'';
  private rekognitionClient?:RekognitionClient;
  private s3Client?:S3Client;
  private get rekognition(){return this.rekognitionClient??=new RekognitionClient({region:this.region,maxAttempts:2});}
  private get s3(){return this.s3Client??=new S3Client({region:this.region,maxAttempts:2});}
  onModuleDestroy(){this.rekognitionClient?.destroy();this.s3Client?.destroy();}
  private bucket=process.env.TRUST_LIVENESS_BUCKET??'';
  async create(checkId:string){
    if(!this.region||!this.bucket||!process.env.TRUST_KMS_KEY_ARN)throw Error('Liveness storage is not configured');
    const [encryption,access,versioning,lifecycle]=await Promise.all([
      this.s3.send(new GetBucketEncryptionCommand({Bucket:this.bucket})),
      this.s3.send(new GetPublicAccessBlockCommand({Bucket:this.bucket})),
      this.s3.send(new GetBucketVersioningCommand({Bucket:this.bucket})),
      this.s3.send(new GetBucketLifecycleConfigurationCommand({Bucket:this.bucket})),
    ]);
    const rule=encryption.ServerSideEncryptionConfiguration?.Rules?.find(r=>
      r.ApplyServerSideEncryptionByDefault?.SSEAlgorithm==='aws:kms'&&
      r.ApplyServerSideEncryptionByDefault.KMSMasterKeyID===process.env.TRUST_KMS_KEY_ARN);
    const block=access.PublicAccessBlockConfiguration;
    const expires=lifecycle.Rules?.some(r=>r.Status==='Enabled'&&r.Expiration?.Days===1&&
      (r.Prefix===''||r.Filter?.Prefix===''||r.Filter&&Object.keys(r.Filter).length===0));
    if(!expires||versioning.Status||!rule||!block?.BlockPublicAcls||!block.BlockPublicPolicy||!block.IgnorePublicAcls||!block.RestrictPublicBuckets)
      throw Error('Private KMS-encrypted verification storage is required');
    const result=await this.rekognition.send(new CreateFaceLivenessSessionCommand({
      ClientRequestToken:checkId,KmsKeyId:process.env.TRUST_KMS_KEY_ARN,
      Settings:{AuditImagesLimit:0,OutputConfig:{S3Bucket:this.bucket,S3KeyPrefix:checkId+'/'}}}));
    if(!result.SessionId)throw Error('Liveness session was not created');
    return {sessionId:result.SessionId,region:this.region};
  }
  async results(sessionId:string){
    const result=await this.rekognition.send(new GetFaceLivenessSessionResultsCommand({SessionId:sessionId}));
    return result;
  }
  async reference(result:Awaited<ReturnType<AwsFaceVerification['results']>>){
    if(result.ReferenceImage?.Bytes)return Buffer.from(result.ReferenceImage.Bytes);
    const object=result.ReferenceImage?.S3Object;
    if(object?.Bucket!==this.bucket||!object?.Name)throw Error('Private liveness reference unavailable');
    const image=await this.s3.send(new GetObjectCommand({Bucket:this.bucket,Key:object.Name}));
    if((image.ContentLength??0)>4*1024*1024)throw Error('Liveness reference exceeds limit');
    if(!image.Body)throw Error('Liveness reference unavailable');
    const chunks:Uint8Array[]=[];let size=0;
    try{for await(const chunk of image.Body as AsyncIterable<Uint8Array>){size+=chunk.length;if(size>4*1024*1024)throw Error('Liveness reference exceeds limit');chunks.push(chunk);}}
    finally{(image.Body as any).destroy?.();}
    return Buffer.concat(chunks);
  }
  async compare(reference:Buffer,profile:Buffer){
    const jpeg=await sharp(profile,{limitInputPixels:16000000}).rotate().resize(1024,1024,{fit:'inside',withoutEnlargement:true}).jpeg().toBuffer();
    const result=await this.rekognition.send(new CompareFacesCommand({SourceImage:{Bytes:reference},TargetImage:{Bytes:jpeg},SimilarityThreshold:0}));
    return {matches:result.FaceMatches??[],unmatched:result.UnmatchedFaces??[]};
  }
  async age(reference:Buffer){
    const result=await this.rekognition.send(new DetectFacesCommand({Image:{Bytes:reference},Attributes:['AGE_RANGE']}));
    return result.FaceDetails??[];
  }
  async duplicates(reference:Buffer){
    if(!process.env.TRUST_FACE_COLLECTION_ID)throw Error('Face deduplication is not configured');
    const result=await this.rekognition.send(new SearchFacesByImageCommand({
      CollectionId:process.env.TRUST_FACE_COLLECTION_ID,Image:{Bytes:reference},MaxFaces:10,FaceMatchThreshold:0}));
    return result.FaceMatches??[];
  }
  async index(reference:Buffer,memberId:string){
    const result=await this.rekognition.send(new IndexFacesCommand({CollectionId:process.env.TRUST_FACE_COLLECTION_ID,
      Image:{Bytes:reference},ExternalImageId:memberId,MaxFaces:1,QualityFilter:'AUTO',DetectionAttributes:[]}));
    return result.FaceRecords?.[0]?.Face?.FaceId;
  }
  async removeFace(id:string){
    await this.rekognition.send(new DeleteFacesCommand({CollectionId:process.env.TRUST_FACE_COLLECTION_ID,FaceIds:[id]}));
  }
  async removeObject(key:string){await this.s3.send(new DeleteObjectCommand({Bucket:this.bucket,Key:key}));}
}
