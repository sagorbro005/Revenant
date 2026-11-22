import { z } from 'zod';

export const ImportRequestSchema = z.strictObject({ url: z.string().max(200) });
export type ImportRequest = z.infer<typeof ImportRequestSchema>;

export const COLLECTION_ID = /^col_[0-9a-f]{24}$/;
export const RECORD_ID = /^rec_[0-9a-f]{24}$/;

export const CollectionParamsSchema = z.strictObject({ collectionId: z.string().regex(COLLECTION_ID) });
export const RecordParamsSchema = z.strictObject({ recordId: z.string().regex(RECORD_ID) });

export interface ApiError {
  readonly error: { readonly code: string; readonly message: string };
}
