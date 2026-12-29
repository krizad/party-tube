import { roomPresets, type RoomPreset } from '@partytube/shared-types';
import { IsIn, IsOptional, IsString, MaxLength } from 'class-validator';

export class CreateRoomDto {
  @IsOptional()
  @IsString()
  @MaxLength(50)
  title?: string;

  @IsOptional()
  @IsIn(Object.keys(roomPresets))
  preset?: RoomPreset;
}
