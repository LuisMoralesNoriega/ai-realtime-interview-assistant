import {
    Controller,
    Post,
    UploadedFile,
    UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { diskStorage } from 'multer';
import ffmpeg from 'fluent-ffmpeg';
import * as path from 'path';
import { TranslationService } from '../translation/translation.service';

@Controller('transcription')
export class TranscriptionController {
    constructor(private readonly translationService: TranslationService) {}

    @Post('audio')
    @UseInterceptors(
        FileInterceptor('audio', {
        storage: diskStorage({
            destination: './uploads',
            filename: (_, file, callback) => {
            callback(null, `${Date.now()}-${file.originalname}`);
            },
        }),
        }),
    )
    async transcribe(@UploadedFile() file: any) {
        const mp3Path = file.path.replace(path.extname(file.path), '.mp3');

        await this.convertToMp3(file.path, mp3Path);

        const text = await this.translationService.transcribeAudio(mp3Path);

        return { text };
    }

    private convertToMp3(inputPath: string, outputPath: string): Promise<void> {
        return new Promise((resolve, reject) => {
            ffmpeg(inputPath)
            .toFormat('mp3')
            .audioCodec('libmp3lame')
            .on('end', () => resolve())
            .on('error', (error) => reject(error))
            .save(outputPath);
            });
        }
}