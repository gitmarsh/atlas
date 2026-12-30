/* Errors and request validation shared by every route. */
import type { FastifyReply, FastifyRequest } from 'fastify';
import { ZodError, type ZodType } from 'zod';

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public details?: Record<string, string>,
  ) {
    super(message);
  }
  static notFound(what: string): ApiError {
    return new ApiError(404, 'not_found', `${what} not found`);
  }
  static badRequest(message: string, details?: Record<string, string>): ApiError {
    return new ApiError(400, 'bad_request', message, details);
  }
  static forbidden(message = 'You do not have access to this record'): ApiError {
    return new ApiError(403, 'forbidden', message);
  }
}

/** Refuses to write over what somebody else saved meanwhile. `seen` is what the sender had in front of them; without it the later one stands. */
export function refuseStale(field: string, seen: string | undefined, stored: string, mine: string): void {
  if (seen === undefined || stored === seen || stored === mine) return;
  throw new ApiError(409, 'conflict', 'Somebody else changed this while you had it open', { [field]: 'Somebody else changed this text while you had it open. Copy yours and open the record again to see theirs, or save again to put yours in its place.' });
}

export function zodDetails(err: ZodError): Record<string, string> {
  const out: Record<string, string> = {};
  for (const issue of err.issues) {
    const key = issue.path.map(String).join('.') || '_';
    if (!(key in out)) out[key] = issue.message;
  }
  return out;
}

/** Parses `data` with a Zod schema; throws a 400 ApiError whose `details` map field -> message. */
export function parse<T>(schema: ZodType<T, any, any>, data: unknown): T {
  const result = schema.safeParse(data);
  if (!result.success) throw ApiError.badRequest('Validation failed', zodDetails(result.error));
  return result.data;
}

/** Parses `data` but reports problems under `details`, for payloads wrapped in an object. */
export function sendError(reply: FastifyReply, err: ApiError): FastifyReply {
  return reply.code(err.status).send({ error: { code: err.code, message: err.message, details: err.details ?? null } });
}

