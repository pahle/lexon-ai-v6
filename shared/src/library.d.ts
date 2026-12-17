import { z } from 'zod';
export declare const LibraryScopeSchema: z.ZodEnum<{
    personal: "personal";
    firm: "firm";
}>;
export type LibraryScope = z.infer<typeof LibraryScopeSchema>;
export declare const LibraryKindSchema: z.ZodEnum<{
    files: "files";
    templates: "templates";
}>;
export type LibraryKind = z.infer<typeof LibraryKindSchema>;
export declare const LibraryCopyInputSchema: z.ZodObject<{
    documentIds: z.ZodArray<z.ZodUUID>;
    targetProjectId: z.ZodUUID;
    targetFolderId: z.ZodOptional<z.ZodUUID>;
}, z.core.$strict>;
export type LibraryCopyInput = z.infer<typeof LibraryCopyInputSchema>;
export declare const LibraryCopyRefusalReasonSchema: z.ZodEnum<{
    folder_not_found: "folder_not_found";
    target_not_accessible: "target_not_accessible";
    not_found: "not_found";
    source_not_ready: "source_not_ready";
}>;
export type LibraryCopyRefusalReason = z.infer<typeof LibraryCopyRefusalReasonSchema>;
export declare const LibraryCopyResultSchema: z.ZodObject<{
    succeeded: z.ZodArray<z.ZodObject<{
        documentId: z.ZodUUID;
        newDocumentId: z.ZodUUID;
        newDocumentVersionId: z.ZodUUID;
    }, z.core.$strict>>;
    refused: z.ZodArray<z.ZodObject<{
        documentId: z.ZodUUID;
        reason: z.ZodEnum<{
            folder_not_found: "folder_not_found";
            target_not_accessible: "target_not_accessible";
            not_found: "not_found";
            source_not_ready: "source_not_ready";
        }>;
    }, z.core.$strict>>;
}, z.core.$strict>;
export type LibraryCopyResult = z.infer<typeof LibraryCopyResultSchema>;
export declare const LibraryPresetSchema: z.ZodObject<{
    id: z.ZodString;
    title: z.ZodString;
    fileName: z.ZodString;
    mediaType: z.ZodLiteral<"application/vnd.openxmlformats-officedocument.wordprocessingml.document">;
    sizeBytes: z.ZodNumber;
    sha256: z.ZodString;
}, z.core.$strict>;
export type LibraryPreset = z.infer<typeof LibraryPresetSchema>;
export declare const LibraryPresetListSchema: z.ZodObject<{
    items: z.ZodArray<z.ZodObject<{
        id: z.ZodString;
        title: z.ZodString;
        fileName: z.ZodString;
        mediaType: z.ZodLiteral<"application/vnd.openxmlformats-officedocument.wordprocessingml.document">;
        sizeBytes: z.ZodNumber;
        sha256: z.ZodString;
    }, z.core.$strict>>;
}, z.core.$strict>;
export type LibraryPresetList = z.infer<typeof LibraryPresetListSchema>;
export declare const LibraryPresetImportInputSchema: z.ZodUnion<readonly [z.ZodObject<{
    targetProjectId: z.ZodUUID;
    targetFolderId: z.ZodOptional<z.ZodUUID>;
}, z.core.$strict>, z.ZodObject<{
    targetLibraryScope: z.ZodEnum<{
        personal: "personal";
        firm: "firm";
    }>;
    targetLibraryKind: z.ZodLiteral<"templates">;
}, z.core.$strict>]>;
export type LibraryPresetImportInput = z.infer<typeof LibraryPresetImportInputSchema>;
export declare const LibraryPresetImportResultSchema: z.ZodObject<{
    documentId: z.ZodUUID;
    documentVersionId: z.ZodUUID;
}, z.core.$strict>;
export type LibraryPresetImportResult = z.infer<typeof LibraryPresetImportResultSchema>;
/** Server-side cap on bulk move resolution (spec section 8: caps are enforced
 * server-side regardless of the client). Matches the list pagination cap so a
 * full page can always move in one call. */
export declare const MOVE_IDS_MAX = 100;
/** Bulk move input for both container shapes and both object kinds. A null
 * target is the container root — this is also remove-from-folder; there is no
 * separate remove operation (spec Q5). Ids must be unique so every input id
 * accounts for exactly one outcome in the result. */
export declare const MoveInputSchema: z.ZodObject<{
    ids: z.ZodArray<z.ZodUUID>;
    targetFolderId: z.ZodNullable<z.ZodUUID>;
}, z.core.$strict>;
export type MoveInput = z.infer<typeof MoveInputSchema>;
/** Closed per-item refusal vocabulary. `not_found` covers items missing or
 * invisible inside the route container's namespace; `target_not_accessible`
 * covers target folders missing or invisible across the container boundary
 * (existence hiding is indistinguishable); `move_cross_container` is the
 * visible foreign-container target; `folder_depth_exceeded` and `move_cycle`
 * are the folder-tree structural refusals. */
export declare const MoveRefusalCodeSchema: z.ZodEnum<{
    folder_depth_exceeded: "folder_depth_exceeded";
    move_cross_container: "move_cross_container";
    target_not_accessible: "target_not_accessible";
    not_found: "not_found";
    forbidden: "forbidden";
    move_cycle: "move_cycle";
}>;
export type MoveRefusalCode = z.infer<typeof MoveRefusalCodeSchema>;
export declare const MoveRefusalSchema: z.ZodObject<{
    id: z.ZodUUID;
    reason: z.ZodEnum<{
        folder_depth_exceeded: "folder_depth_exceeded";
        move_cross_container: "move_cross_container";
        target_not_accessible: "target_not_accessible";
        not_found: "not_found";
        forbidden: "forbidden";
        move_cycle: "move_cycle";
    }>;
}, z.core.$strict>;
export type MoveRefusal = z.infer<typeof MoveRefusalSchema>;
/** Bulk move result: never partial-silent. Every input id appears exactly
 * once — in `succeeded` or in `refused` — in input order, so optimistic UI
 * reverts can be keyed per item without guessing. */
export declare const MoveResultSchema: z.ZodObject<{
    succeeded: z.ZodArray<z.ZodUUID>;
    refused: z.ZodArray<z.ZodObject<{
        id: z.ZodUUID;
        reason: z.ZodEnum<{
            folder_depth_exceeded: "folder_depth_exceeded";
            move_cross_container: "move_cross_container";
            target_not_accessible: "target_not_accessible";
            not_found: "not_found";
            forbidden: "forbidden";
            move_cycle: "move_cycle";
        }>;
    }, z.core.$strict>>;
}, z.core.$strict>;
export type MoveResult = z.infer<typeof MoveResultSchema>;
export declare const FolderSchema: z.ZodObject<{
    id: z.ZodUUID;
    parentId: z.ZodNullable<z.ZodUUID>;
    name: z.ZodString;
    directDocumentCount: z.ZodNumber;
    createdByUserId: z.ZodUUID;
    createdAt: z.ZodISODateTime;
    updatedAt: z.ZodISODateTime;
}, z.core.$strict>;
export type Folder = z.infer<typeof FolderSchema>;
export declare const FolderBreadcrumbSchema: z.ZodObject<{
    id: z.ZodUUID;
    name: z.ZodString;
}, z.core.$strict>;
export type FolderBreadcrumb = z.infer<typeof FolderBreadcrumbSchema>;
/** The document wire shape reused inside folder tree levels. `projectId` is
 * nullable because the same document substrate now serves libraries; the
 * library triple is nullable for the same reason. Exactly one container arm
 * is populated by the backend. `folderId` is the level placement fact the
 * original matter document shape did not need. */
export declare const LibraryDocumentSchema: z.ZodObject<{
    id: z.ZodUUID;
    displayName: z.ZodString;
    versionCount: z.ZodNumber;
    currentVersion: z.ZodNullable<z.ZodObject<{
        id: z.ZodUUID;
        versionNumber: z.ZodNumber;
        mediaType: z.ZodEnum<{
            "application/pdf": "application/pdf";
            "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
            "application/msword": "application/msword";
            "image/png": "image/png";
            "image/jpeg": "image/jpeg";
            "image/tiff": "image/tiff";
        }>;
        sizeBytes: z.ZodNumber;
        status: z.ZodEnum<{
            failed: "failed";
            ready: "ready";
            uploaded: "uploaded";
            scanning: "scanning";
            validating: "validating";
            converting: "converting";
            extracting: "extracting";
            chunking: "chunking";
            blocked: "blocked";
        }>;
        stage: z.ZodNullable<z.ZodEnum<{
            scan: "scan";
            validate: "validate";
            convert: "convert";
            extract: "extract";
            chunk: "chunk";
        }>>;
        reasonCode: z.ZodNullable<z.ZodEnum<{
            folder_depth_exceeded: "folder_depth_exceeded";
            unsupported_type: "unsupported_type";
            file_too_large: "file_too_large";
            batch_too_large: "batch_too_large";
            too_many_files: "too_many_files";
            size_mismatch: "size_mismatch";
            magic_mismatch: "magic_mismatch";
            checksum_mismatch: "checksum_mismatch";
            scan_unavailable: "scan_unavailable";
            malware_detected: "malware_detected";
            invalid_pdf: "invalid_pdf";
            invalid_docx: "invalid_docx";
            password_protected: "password_protected";
            archive_limits: "archive_limits";
            xml_forbidden: "xml_forbidden";
            page_limit: "page_limit";
            parser_timeout: "parser_timeout";
            parser_memory: "parser_memory";
            processing_unavailable: "processing_unavailable";
            image_decode_failed: "image_decode_failed";
            conversion_failed: "conversion_failed";
            ocr_failed: "ocr_failed";
            preview_failed: "preview_failed";
            folder_name_collision: "folder_name_collision";
            folder_not_found: "folder_not_found";
            move_cross_container: "move_cross_container";
            target_not_accessible: "target_not_accessible";
        }>>;
        pageCount: z.ZodNullable<z.ZodNumber>;
        lowTextPages: z.ZodArray<z.ZodNumber>;
        language: z.ZodNullable<z.ZodString>;
        processingAttempts: z.ZodNumber;
        ocrState: z.ZodEnum<{
            queued: "queued";
            running: "running";
            failed: "failed";
            done: "done";
            not_needed: "not_needed";
            waiting_capacity: "waiting_capacity";
            done_partial: "done_partial";
        }>;
        ocrPagesDone: z.ZodNullable<z.ZodNumber>;
        ocrPagesTotal: z.ZodNullable<z.ZodNumber>;
        ocrPageLimitTotal: z.ZodNullable<z.ZodNumber>;
        ocrLowConfidencePages: z.ZodArray<z.ZodNumber>;
        ocrArtifactAvailable: z.ZodBoolean;
        previewState: z.ZodEnum<{
            unavailable: "unavailable";
            not_needed: "not_needed";
            preparing: "preparing";
            ready: "ready";
        }>;
        uploadedByUserId: z.ZodUUID;
        uploadedByName: z.ZodOptional<z.ZodString>;
        originalFileName: z.ZodOptional<z.ZodString>;
        createdAt: z.ZodISODateTime;
        activatedAt: z.ZodNullable<z.ZodISODateTime>;
        processedAt: z.ZodNullable<z.ZodISODateTime>;
    }, z.core.$strict>>;
    uploadedByUserId: z.ZodUUID;
    uploadedByName: z.ZodOptional<z.ZodString>;
    createdAt: z.ZodISODateTime;
    updatedAt: z.ZodISODateTime;
    projectId: z.ZodNullable<z.ZodUUID>;
    folderId: z.ZodNullable<z.ZodUUID>;
    libraryScope: z.ZodNullable<z.ZodEnum<{
        personal: "personal";
        firm: "firm";
    }>>;
    libraryKind: z.ZodNullable<z.ZodEnum<{
        files: "files";
        templates: "templates";
    }>>;
    libraryOwnerUserId: z.ZodNullable<z.ZodUUID>;
}, z.core.$strict>;
export type LibraryDocument = z.infer<typeof LibraryDocumentSchema>;
export declare const LibraryDocumentPageSchema: z.ZodObject<{
    items: z.ZodArray<z.ZodObject<{
        id: z.ZodUUID;
        displayName: z.ZodString;
        versionCount: z.ZodNumber;
        currentVersion: z.ZodNullable<z.ZodObject<{
            id: z.ZodUUID;
            versionNumber: z.ZodNumber;
            mediaType: z.ZodEnum<{
                "application/pdf": "application/pdf";
                "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
                "application/msword": "application/msword";
                "image/png": "image/png";
                "image/jpeg": "image/jpeg";
                "image/tiff": "image/tiff";
            }>;
            sizeBytes: z.ZodNumber;
            status: z.ZodEnum<{
                failed: "failed";
                ready: "ready";
                uploaded: "uploaded";
                scanning: "scanning";
                validating: "validating";
                converting: "converting";
                extracting: "extracting";
                chunking: "chunking";
                blocked: "blocked";
            }>;
            stage: z.ZodNullable<z.ZodEnum<{
                scan: "scan";
                validate: "validate";
                convert: "convert";
                extract: "extract";
                chunk: "chunk";
            }>>;
            reasonCode: z.ZodNullable<z.ZodEnum<{
                folder_depth_exceeded: "folder_depth_exceeded";
                unsupported_type: "unsupported_type";
                file_too_large: "file_too_large";
                batch_too_large: "batch_too_large";
                too_many_files: "too_many_files";
                size_mismatch: "size_mismatch";
                magic_mismatch: "magic_mismatch";
                checksum_mismatch: "checksum_mismatch";
                scan_unavailable: "scan_unavailable";
                malware_detected: "malware_detected";
                invalid_pdf: "invalid_pdf";
                invalid_docx: "invalid_docx";
                password_protected: "password_protected";
                archive_limits: "archive_limits";
                xml_forbidden: "xml_forbidden";
                page_limit: "page_limit";
                parser_timeout: "parser_timeout";
                parser_memory: "parser_memory";
                processing_unavailable: "processing_unavailable";
                image_decode_failed: "image_decode_failed";
                conversion_failed: "conversion_failed";
                ocr_failed: "ocr_failed";
                preview_failed: "preview_failed";
                folder_name_collision: "folder_name_collision";
                folder_not_found: "folder_not_found";
                move_cross_container: "move_cross_container";
                target_not_accessible: "target_not_accessible";
            }>>;
            pageCount: z.ZodNullable<z.ZodNumber>;
            lowTextPages: z.ZodArray<z.ZodNumber>;
            language: z.ZodNullable<z.ZodString>;
            processingAttempts: z.ZodNumber;
            ocrState: z.ZodEnum<{
                queued: "queued";
                running: "running";
                failed: "failed";
                done: "done";
                not_needed: "not_needed";
                waiting_capacity: "waiting_capacity";
                done_partial: "done_partial";
            }>;
            ocrPagesDone: z.ZodNullable<z.ZodNumber>;
            ocrPagesTotal: z.ZodNullable<z.ZodNumber>;
            ocrPageLimitTotal: z.ZodNullable<z.ZodNumber>;
            ocrLowConfidencePages: z.ZodArray<z.ZodNumber>;
            ocrArtifactAvailable: z.ZodBoolean;
            previewState: z.ZodEnum<{
                unavailable: "unavailable";
                not_needed: "not_needed";
                preparing: "preparing";
                ready: "ready";
            }>;
            uploadedByUserId: z.ZodUUID;
            uploadedByName: z.ZodOptional<z.ZodString>;
            originalFileName: z.ZodOptional<z.ZodString>;
            createdAt: z.ZodISODateTime;
            activatedAt: z.ZodNullable<z.ZodISODateTime>;
            processedAt: z.ZodNullable<z.ZodISODateTime>;
        }, z.core.$strict>>;
        uploadedByUserId: z.ZodUUID;
        uploadedByName: z.ZodOptional<z.ZodString>;
        createdAt: z.ZodISODateTime;
        updatedAt: z.ZodISODateTime;
        projectId: z.ZodNullable<z.ZodUUID>;
        folderId: z.ZodNullable<z.ZodUUID>;
        libraryScope: z.ZodNullable<z.ZodEnum<{
            personal: "personal";
            firm: "firm";
        }>>;
        libraryKind: z.ZodNullable<z.ZodEnum<{
            files: "files";
            templates: "templates";
        }>>;
        libraryOwnerUserId: z.ZodNullable<z.ZodUUID>;
    }, z.core.$strict>>;
    pageInfo: z.ZodObject<{
        nextCursor: z.ZodNullable<z.ZodString>;
    }, z.core.$strict>;
}, z.core.$strict>;
export type LibraryDocumentPage = z.infer<typeof LibraryDocumentPageSchema>;
export declare const FolderTreeNoticeSchema: z.ZodEnum<{
    folder_not_found: "folder_not_found";
}>;
export type FolderTreeNotice = z.infer<typeof FolderTreeNoticeSchema>;
/** One tree level: every direct child folder, plus one keyset page of direct
 * child documents. `folder: null` is the root level; `notice` is present only
 * when a deep-linked folder no longer exists or is no longer visible and the
 * backend deliberately answered the root level instead. */
export declare const FolderTreeLevelSchema: z.ZodObject<{
    folder: z.ZodNullable<z.ZodObject<{
        id: z.ZodUUID;
        parentId: z.ZodNullable<z.ZodUUID>;
        name: z.ZodString;
        directDocumentCount: z.ZodNumber;
        createdByUserId: z.ZodUUID;
        createdAt: z.ZodISODateTime;
        updatedAt: z.ZodISODateTime;
    }, z.core.$strict>>;
    notice: z.ZodOptional<z.ZodEnum<{
        folder_not_found: "folder_not_found";
    }>>;
    breadcrumbs: z.ZodArray<z.ZodObject<{
        id: z.ZodUUID;
        name: z.ZodString;
    }, z.core.$strict>>;
    folders: z.ZodArray<z.ZodObject<{
        id: z.ZodUUID;
        parentId: z.ZodNullable<z.ZodUUID>;
        name: z.ZodString;
        directDocumentCount: z.ZodNumber;
        createdByUserId: z.ZodUUID;
        createdAt: z.ZodISODateTime;
        updatedAt: z.ZodISODateTime;
    }, z.core.$strict>>;
    documents: z.ZodObject<{
        items: z.ZodArray<z.ZodObject<{
            id: z.ZodUUID;
            displayName: z.ZodString;
            versionCount: z.ZodNumber;
            currentVersion: z.ZodNullable<z.ZodObject<{
                id: z.ZodUUID;
                versionNumber: z.ZodNumber;
                mediaType: z.ZodEnum<{
                    "application/pdf": "application/pdf";
                    "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
                    "application/msword": "application/msword";
                    "image/png": "image/png";
                    "image/jpeg": "image/jpeg";
                    "image/tiff": "image/tiff";
                }>;
                sizeBytes: z.ZodNumber;
                status: z.ZodEnum<{
                    failed: "failed";
                    ready: "ready";
                    uploaded: "uploaded";
                    scanning: "scanning";
                    validating: "validating";
                    converting: "converting";
                    extracting: "extracting";
                    chunking: "chunking";
                    blocked: "blocked";
                }>;
                stage: z.ZodNullable<z.ZodEnum<{
                    scan: "scan";
                    validate: "validate";
                    convert: "convert";
                    extract: "extract";
                    chunk: "chunk";
                }>>;
                reasonCode: z.ZodNullable<z.ZodEnum<{
                    folder_depth_exceeded: "folder_depth_exceeded";
                    unsupported_type: "unsupported_type";
                    file_too_large: "file_too_large";
                    batch_too_large: "batch_too_large";
                    too_many_files: "too_many_files";
                    size_mismatch: "size_mismatch";
                    magic_mismatch: "magic_mismatch";
                    checksum_mismatch: "checksum_mismatch";
                    scan_unavailable: "scan_unavailable";
                    malware_detected: "malware_detected";
                    invalid_pdf: "invalid_pdf";
                    invalid_docx: "invalid_docx";
                    password_protected: "password_protected";
                    archive_limits: "archive_limits";
                    xml_forbidden: "xml_forbidden";
                    page_limit: "page_limit";
                    parser_timeout: "parser_timeout";
                    parser_memory: "parser_memory";
                    processing_unavailable: "processing_unavailable";
                    image_decode_failed: "image_decode_failed";
                    conversion_failed: "conversion_failed";
                    ocr_failed: "ocr_failed";
                    preview_failed: "preview_failed";
                    folder_name_collision: "folder_name_collision";
                    folder_not_found: "folder_not_found";
                    move_cross_container: "move_cross_container";
                    target_not_accessible: "target_not_accessible";
                }>>;
                pageCount: z.ZodNullable<z.ZodNumber>;
                lowTextPages: z.ZodArray<z.ZodNumber>;
                language: z.ZodNullable<z.ZodString>;
                processingAttempts: z.ZodNumber;
                ocrState: z.ZodEnum<{
                    queued: "queued";
                    running: "running";
                    failed: "failed";
                    done: "done";
                    not_needed: "not_needed";
                    waiting_capacity: "waiting_capacity";
                    done_partial: "done_partial";
                }>;
                ocrPagesDone: z.ZodNullable<z.ZodNumber>;
                ocrPagesTotal: z.ZodNullable<z.ZodNumber>;
                ocrPageLimitTotal: z.ZodNullable<z.ZodNumber>;
                ocrLowConfidencePages: z.ZodArray<z.ZodNumber>;
                ocrArtifactAvailable: z.ZodBoolean;
                previewState: z.ZodEnum<{
                    unavailable: "unavailable";
                    not_needed: "not_needed";
                    preparing: "preparing";
                    ready: "ready";
                }>;
                uploadedByUserId: z.ZodUUID;
                uploadedByName: z.ZodOptional<z.ZodString>;
                originalFileName: z.ZodOptional<z.ZodString>;
                createdAt: z.ZodISODateTime;
                activatedAt: z.ZodNullable<z.ZodISODateTime>;
                processedAt: z.ZodNullable<z.ZodISODateTime>;
            }, z.core.$strict>>;
            uploadedByUserId: z.ZodUUID;
            uploadedByName: z.ZodOptional<z.ZodString>;
            createdAt: z.ZodISODateTime;
            updatedAt: z.ZodISODateTime;
            projectId: z.ZodNullable<z.ZodUUID>;
            folderId: z.ZodNullable<z.ZodUUID>;
            libraryScope: z.ZodNullable<z.ZodEnum<{
                personal: "personal";
                firm: "firm";
            }>>;
            libraryKind: z.ZodNullable<z.ZodEnum<{
                files: "files";
                templates: "templates";
            }>>;
            libraryOwnerUserId: z.ZodNullable<z.ZodUUID>;
        }, z.core.$strict>>;
        pageInfo: z.ZodObject<{
            nextCursor: z.ZodNullable<z.ZodString>;
        }, z.core.$strict>;
    }, z.core.$strict>;
}, z.core.$strict>;
export type FolderTreeLevel = z.infer<typeof FolderTreeLevelSchema>;
export declare const FolderCreateInputSchema: z.ZodObject<{
    name: z.ZodString;
    parentId: z.ZodOptional<z.ZodUUID>;
}, z.core.$strict>;
export type FolderCreateInput = z.infer<typeof FolderCreateInputSchema>;
export declare const FolderRenameInputSchema: z.ZodObject<{
    name: z.ZodString;
}, z.core.$strict>;
export type FolderRenameInput = z.infer<typeof FolderRenameInputSchema>;
export declare const FolderTreeQuerySchema: z.ZodObject<{
    folderId: z.ZodOptional<z.ZodUUID>;
    sort: z.ZodDefault<z.ZodOptional<z.ZodEnum<{
        name: "name";
        uploaded: "uploaded";
    }>>>;
    cursor: z.ZodOptional<z.ZodString>;
    limit: z.ZodOptional<z.ZodNumber>;
}, z.core.$strict>;
export type FolderTreeQuery = z.infer<typeof FolderTreeQuerySchema>;
/** Closed refusal vocabulary shared by folder operations. Task 3 uses only
 * folder_depth_exceeded; the remaining codes reserve the task-4/5 boundary
 * vocabulary so clients do not invent string matching later. */
export declare const FolderRefusalCodeSchema: z.ZodEnum<{
    folder_depth_exceeded: "folder_depth_exceeded";
    folder_not_found: "folder_not_found";
    move_cross_container: "move_cross_container";
    target_not_accessible: "target_not_accessible";
}>;
export type FolderRefusalCode = z.infer<typeof FolderRefusalCodeSchema>;
export declare const LibraryFileTypeSchema: z.ZodEnum<{
    pdf: "pdf";
    word: "word";
    image: "image";
}>;
export type LibraryFileType = z.infer<typeof LibraryFileTypeSchema>;
export declare const LIBRARY_FILE_TYPE_MEDIA_TYPES: Record<LibraryFileType, readonly string[]>;
export declare const LibraryDocumentSearchInputSchema: z.ZodObject<{
    query: z.ZodOptional<z.ZodString>;
    type: z.ZodOptional<z.ZodEnum<{
        pdf: "pdf";
        word: "word";
        image: "image";
    }>>;
    cursor: z.ZodOptional<z.ZodString>;
    limit: z.ZodOptional<z.ZodCoercedNumber<unknown>>;
}, z.core.$strict>;
export type LibraryDocumentSearchInput = z.infer<typeof LibraryDocumentSearchInputSchema>;
export declare const LibraryDocumentSearchResultSchema: z.ZodObject<{
    items: z.ZodArray<z.ZodObject<{
        projectId: z.ZodNullable<z.ZodUUID>;
        folderId: z.ZodNullable<z.ZodUUID>;
        id: z.ZodUUID;
        displayName: z.ZodString;
        versionCount: z.ZodNumber;
        currentVersion: z.ZodNullable<z.ZodObject<{
            id: z.ZodUUID;
            versionNumber: z.ZodNumber;
            mediaType: z.ZodEnum<{
                "application/pdf": "application/pdf";
                "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
                "application/msword": "application/msword";
                "image/png": "image/png";
                "image/jpeg": "image/jpeg";
                "image/tiff": "image/tiff";
            }>;
            sizeBytes: z.ZodNumber;
            status: z.ZodEnum<{
                failed: "failed";
                ready: "ready";
                uploaded: "uploaded";
                scanning: "scanning";
                validating: "validating";
                converting: "converting";
                extracting: "extracting";
                chunking: "chunking";
                blocked: "blocked";
            }>;
            stage: z.ZodNullable<z.ZodEnum<{
                scan: "scan";
                validate: "validate";
                convert: "convert";
                extract: "extract";
                chunk: "chunk";
            }>>;
            reasonCode: z.ZodNullable<z.ZodEnum<{
                folder_depth_exceeded: "folder_depth_exceeded";
                unsupported_type: "unsupported_type";
                file_too_large: "file_too_large";
                batch_too_large: "batch_too_large";
                too_many_files: "too_many_files";
                size_mismatch: "size_mismatch";
                magic_mismatch: "magic_mismatch";
                checksum_mismatch: "checksum_mismatch";
                scan_unavailable: "scan_unavailable";
                malware_detected: "malware_detected";
                invalid_pdf: "invalid_pdf";
                invalid_docx: "invalid_docx";
                password_protected: "password_protected";
                archive_limits: "archive_limits";
                xml_forbidden: "xml_forbidden";
                page_limit: "page_limit";
                parser_timeout: "parser_timeout";
                parser_memory: "parser_memory";
                processing_unavailable: "processing_unavailable";
                image_decode_failed: "image_decode_failed";
                conversion_failed: "conversion_failed";
                ocr_failed: "ocr_failed";
                preview_failed: "preview_failed";
                folder_name_collision: "folder_name_collision";
                folder_not_found: "folder_not_found";
                move_cross_container: "move_cross_container";
                target_not_accessible: "target_not_accessible";
            }>>;
            pageCount: z.ZodNullable<z.ZodNumber>;
            lowTextPages: z.ZodArray<z.ZodNumber>;
            language: z.ZodNullable<z.ZodString>;
            processingAttempts: z.ZodNumber;
            ocrState: z.ZodEnum<{
                queued: "queued";
                running: "running";
                failed: "failed";
                done: "done";
                not_needed: "not_needed";
                waiting_capacity: "waiting_capacity";
                done_partial: "done_partial";
            }>;
            ocrPagesDone: z.ZodNullable<z.ZodNumber>;
            ocrPagesTotal: z.ZodNullable<z.ZodNumber>;
            ocrPageLimitTotal: z.ZodNullable<z.ZodNumber>;
            ocrLowConfidencePages: z.ZodArray<z.ZodNumber>;
            ocrArtifactAvailable: z.ZodBoolean;
            previewState: z.ZodEnum<{
                unavailable: "unavailable";
                not_needed: "not_needed";
                preparing: "preparing";
                ready: "ready";
            }>;
            uploadedByUserId: z.ZodUUID;
            uploadedByName: z.ZodOptional<z.ZodString>;
            originalFileName: z.ZodOptional<z.ZodString>;
            createdAt: z.ZodISODateTime;
            activatedAt: z.ZodNullable<z.ZodISODateTime>;
            processedAt: z.ZodNullable<z.ZodISODateTime>;
        }, z.core.$strict>>;
        uploadedByUserId: z.ZodUUID;
        uploadedByName: z.ZodOptional<z.ZodString>;
        createdAt: z.ZodISODateTime;
        updatedAt: z.ZodISODateTime;
    }, z.core.$strict>>;
    pageInfo: z.ZodObject<{
        nextCursor: z.ZodNullable<z.ZodString>;
    }, z.core.$strict>;
}, z.core.$strict>;
export type LibraryDocumentSearchResult = z.infer<typeof LibraryDocumentSearchResultSchema>;
/** Exact-count confirmation contract for folder cascade delete (spec §3 Q4):
 * the UI enumerates fresh counts, the user confirms them, and the execution
 * re-verifies the same counts under lock — a mismatch is a state conflict,
 * never a partial cascade. folderCount includes the target folder itself. */
export declare const FolderDeleteCountsSchema: z.ZodObject<{
    folderCount: z.ZodNumber;
    documentCount: z.ZodNumber;
}, z.core.$strict>;
export type FolderDeleteCounts = z.infer<typeof FolderDeleteCountsSchema>;
export declare const FolderDeleteInputSchema: z.ZodObject<{
    folderCount: z.ZodNumber;
    documentCount: z.ZodNumber;
}, z.core.$strict>;
export type FolderDeleteInput = z.infer<typeof FolderDeleteInputSchema>;
export declare const DOCUMENTS_BULK_DELETE_CAP = 100;
export declare const DocumentsBulkDeleteInputSchema: z.ZodObject<{
    ids: z.ZodArray<z.ZodUUID>;
}, z.core.$strict>;
export type DocumentsBulkDeleteInput = z.infer<typeof DocumentsBulkDeleteInputSchema>;
/** Per-item refusal vocabulary for bulk delete. not_found collapses absent,
 * cross-container, and invisible identically; forbidden is the visible-but-
 * insufficient-role lane (the M1 distinction). */
export declare const DocumentBulkDeleteRefusalReasonSchema: z.ZodEnum<{
    not_found: "not_found";
    forbidden: "forbidden";
    legal_hold: "legal_hold";
}>;
export type DocumentBulkDeleteRefusalReason = z.infer<typeof DocumentBulkDeleteRefusalReasonSchema>;
export declare const BulkDeleteResultSchema: z.ZodObject<{
    succeeded: z.ZodArray<z.ZodUUID>;
    refused: z.ZodArray<z.ZodObject<{
        id: z.ZodUUID;
        reason: z.ZodEnum<{
            not_found: "not_found";
            forbidden: "forbidden";
            legal_hold: "legal_hold";
        }>;
    }, z.core.$strict>>;
}, z.core.$strict>;
export type BulkDeleteResult = z.infer<typeof BulkDeleteResultSchema>;
