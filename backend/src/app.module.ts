import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { TranslationService } from './translation/translation.service';
import { ChatGateway } from './chat/chat.gateway';
import { TranscriptionController } from './transcription/transcription.controller';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
    }),
  ],
  controllers: [AppController, TranscriptionController],
  providers: [AppService, TranslationService, ChatGateway],
})
export class AppModule {}