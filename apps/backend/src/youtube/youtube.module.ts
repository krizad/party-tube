import { Module } from '@nestjs/common';
import { YoutubeService } from './youtube.service';
import { LyricsService } from './lyrics.service';
import { YoutubeController } from './youtube.controller';

@Module({
  controllers: [YoutubeController],
  providers: [YoutubeService, LyricsService],
  exports: [YoutubeService],
})
export class YoutubeModule {}
