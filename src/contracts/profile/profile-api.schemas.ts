import { z } from 'zod'
import { errorBodySchema } from '../../common/http/app-error.js'
import { profileDocumentSchema } from './profile.schemas.js'

/** The API contract around the document; OpenAPI is generated from these schemas. */

const version = z.int().min(1)
const sha256 = z.string().regex(/^[0-9a-f]{64}$/)

export const profileSchema = z
    .object({
        /** Bumped by every save; the snapshot of that version holds the same document. */
        version,
        updatedAt: z.iso.datetime(),
        document: profileDocumentSchema,
    })
    .meta({
        id: 'Profile',
    })
export type Profile = z.infer<typeof profileSchema>

// Strict: a misspelled `baseVersion` must not turn into a save that overwrites.
export const saveProfileSchema = z
    .strictObject({
        /** The whole document; it replaces the stored one. */
        document: profileDocumentSchema,
        /**
         * The version the edit started from; 0: no profile yet. Given and not
         * the current version: 409 and nothing is saved. Left out: the save
         * always wins.
         */
        baseVersion: z.int().min(0).optional(),
    })
    .meta({
        id: 'SaveProfile',
    })
export type SaveProfile = z.output<typeof saveProfileSchema>

export const savedProfileSchema = z
    .object({
        version,
        /** SHA-256 of the saved document as canonical JSON (sorted keys). */
        sha256,
        updatedAt: z.iso.datetime(),
    })
    .meta({
        id: 'SavedProfile',
    })
export type SavedProfile = z.infer<typeof savedProfileSchema>

export const profileVersionSummarySchema = z
    .object({
        version,
        sha256,
        createdAt: z.iso.datetime(),
    })
    .meta({
        id: 'ProfileVersionSummary',
    })
export type ProfileVersionSummary = z.infer<typeof profileVersionSummarySchema>

/** Newest first, at most `PROFILE_VERSIONS_LIMIT`. */
export const profileVersionListSchema = z.array(profileVersionSummarySchema).meta({
    id: 'ProfileVersionList',
})

export const profileVersionSchema = z
    .object({
        version,
        createdAt: z.iso.datetime(),
        /** The document as it was saved. */
        document: profileDocumentSchema,
    })
    .meta({
        id: 'ProfileVersion',
    })
export type ProfileVersion = z.infer<typeof profileVersionSchema>

/** The body of the 409 of a save: the contract error plus the version that is current now. */
export const profileConflictSchema = errorBodySchema
    .extend({
        /** 0: there is no profile. */
        currentVersion: z.int().min(0),
    })
    .meta({
        id: 'ProfileConflict',
    })
