import {
  MessageBody,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import { Server } from 'socket.io';
import { TranslationService } from '../translation/translation.service';

type TranslateMessagePayload = {
  message: string;
  targetLanguage: string;
  mode?: 'translator' | 'live_caption';
};

type InterviewAssistantPayload = {
  question: string;
};

@WebSocketGateway({
  cors: {
    origin: 'http://localhost:5173',
  },
})
export class ChatGateway {
  @WebSocketServer()
  server!: Server;

  constructor(private readonly translationService: TranslationService) {}

  @SubscribeMessage('translate_message')
  async handleTranslateMessage(
    @MessageBody() payload: TranslateMessagePayload,
  ): Promise<void> {
    const translationId = Date.now().toString();
    const mode = payload.mode ?? 'translator';

    this.server.emit('translation_started', {
      id: translationId,
      originalMessage: payload.message,
      targetLanguage: payload.targetLanguage,
      createdAt: new Date().toISOString(),
      mode,
    });

    await this.translationService.streamTranslation(
      payload.message,
      payload.targetLanguage,
      (chunk: string) => {
        this.server.emit('translation_chunk', {
          id: translationId,
          chunk,
          mode,
        });
      },
    );

    this.server.emit('translation_completed', {
      id: translationId,
      mode,
    });
  }

  @SubscribeMessage('analyze_interview_question')
  async handleAnalyzeInterviewQuestion(
    @MessageBody() payload: InterviewAssistantPayload,
  ): Promise<void> {
    const result = await this.translationService.generateSuggestedAnswer(
      payload.question,
    );

    this.server.emit('interview_analysis_completed', {
      question: payload.question,
      result,
      createdAt: new Date().toISOString(),
    });
  }
}