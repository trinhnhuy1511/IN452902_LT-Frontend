import { httpClient } from '../../../shared/api/http-client'
import { pagedSchema, type Paged } from '../../../shared/api/pagination'
import { parseResponse } from '../../../shared/api/parse'
import { eventDtoSchema } from '../dto/event.dto'
import type { EventItem, EventQuery } from '../model/event'
import type { EventFormValues } from '../model/event-form.schema'
import { toCreateEventDto, toEvent, toEventQueryDto } from '../model/event.mapper'

// Tầng api: biết URL và DTO; trả về MODEL cho tầng hook. Không biết gì về React.
export const eventsApi = {
  async list(query: EventQuery, signal?: AbortSignal): Promise<Paged<EventItem>> {
    void [query, signal]
    throw new Error('TODO(ch5-T3): viết eventsApi.list')
  },

  async getById(id: string, signal?: AbortSignal): Promise<EventItem> {
    void [id, signal]
    throw new Error('TODO(ch5-T3): viết eventsApi.getById')
  },

  async create(values: EventFormValues): Promise<EventItem> {
    void [values]
    throw new Error('TODO(ch5-T6): viết eventsApi.create')
  },

  async update(id: string, values: EventFormValues): Promise<void> {
    void [id, values]
    throw new Error('TODO(ch5-T6): viết eventsApi.update')
  },

  async remove(id: string): Promise<void> {
    void id
    throw new Error('TODO(ch5-T6): viết eventsApi.remove')
  },
}
