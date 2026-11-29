import { z } from 'zod'
import { interviewResults, interviewStages, taskKinds, taskStatuses } from './kinds.js'

/** Interviews and tasks as an application's detail and the agenda show them (copy of tailor-api-tracker). */

const day = z.iso.date()

export const interviewSchema = z
    .object({
        id: z.uuid(),
        applicationId: z.uuid(),
        /** The day in `timeZone`. */
        day,
        /** Null when only the day is known. */
        startsAt: z.iso.datetime().nullable(),
        endsAt: z.iso.datetime().nullable(),
        timeZone: z.string(),
        stage: z.enum(interviewStages),
        /** Null while it is ahead. */
        result: z.enum(interviewResults).nullable(),
        /** Where it went wrong, which questions. */
        issues: z.string(),
        /** Why they said no. */
        reason: z.string(),
        /** What was agreed next: links, who, the time as written. */
        next: z.string(),
        externalRef: z.string().nullable(),
        revision: z.int(),
        createdAt: z.iso.datetime(),
        updatedAt: z.iso.datetime(),
    })
    .meta({
        id: 'Interview',
    })
export type Interview = z.output<typeof interviewSchema>

export const taskSchema = z
    .object({
        id: z.uuid(),
        /** Null for a task of no application yet (the company is in `company`). */
        applicationId: z.uuid().nullable(),
        company: z.string().nullable(),
        kind: z.enum(taskKinds),
        /** What they ask. */
        ask: z.string(),
        /** What to do about it. */
        todo: z.string(),
        status: z.enum(taskStatuses),
        /** The day of the mail. */
        receivedOn: day.nullable(),
        dueOn: day.nullable(),
        link: z.string().nullable(),
        externalRef: z.string().nullable(),
        revision: z.int(),
        createdAt: z.iso.datetime(),
        updatedAt: z.iso.datetime(),
    })
    .meta({
        id: 'Task',
    })
export type Task = z.output<typeof taskSchema>
