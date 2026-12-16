import { z } from 'zod'

// EventDto: đúng tên trường và kiểu mà server gửi về (contract mock API — xem mock-api/README.md)
export type EventDto = {
  id: string
  name: string
  description: string
  clubId: string
  location: string
  startTime: string
  capacity: number
  createdAt: string
  registeredCount: number
}

// TODO(ch5-T3): viết schema Zod cho EventDto
export const eventDtoSchema: z.ZodType<EventDto> = z.any()

// Body của POST/PUT /api/events
export type CreateEventDto = {
  name: string
  description: string
  clubId: string
  location: string
  startTime: string
  capacity: number
}

// Tham số query của GET /api/events
export type EventQueryDto = {
  q?: string
  clubId?: string
  from?: string
  page: number
  pageSize: number
}
