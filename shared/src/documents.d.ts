import { z } from 'zod';
export declare const DOCUMENT_ACCEPTED_MEDIA_TYPES: readonly ["pdf", "docx", "doc", "png", "jpeg", "tiff"];
export declare const DocumentAcceptedMediaTypeSchema: z.ZodEnum<{
    pdf: "pdf";
    docx: "docx";
    doc: "doc";
    png: "png";
    jpeg: "jpeg";
    tiff: "tiff";
}>;
export type DocumentAcceptedMediaType = z.infer<typeof DocumentAcceptedMediaTypeSchema>;
/** One accepted-type list shared by the upload dialog, session schema,
 * complete-time magic verification, and refusal copy. Short type order is
 * contractual and stable. */
export declare const DOCUMENT_ACCEPTED_TYPES: readonly [{
    readonly shortType: "pdf";
    readonly mediaType: "application/pdf";
    readonly extensions: readonly [".pdf"];
    readonly label: "PDF";
}, {
    readonly shortType: "docx";
    readonly mediaType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
    readonly extensions: readonly [".docx"];
    readonly label: "DOCX";
}, {
    readonly shortType: "doc";
    readonly mediaType: "application/msword";
    readonly extensions: readonly [".doc"];
    readonly label: "DOC";
}, {
    readonly shortType: "png";
    readonly mediaType: "image/png";
    readonly extensions: readonly [".png"];
    readonly label: "PNG";
}, {
    readonly shortType: "jpeg";
    readonly mediaType: "image/jpeg";
    readonly extensions: readonly [".jpg", ".jpeg"];
    readonly label: "JPEG";
}, {
    readonly shortType: "tiff";
    readonly mediaType: "image/tiff";
    readonly extensions: readonly [".tif", ".tiff"];
    readonly label: "TIFF";
}];
export declare const DOCUMENT_ACCEPTED_EXTENSIONS: (".pdf" | ".docx" | ".doc" | ".png" | ".jpg" | ".jpeg" | ".tif" | ".tiff")[];
export declare const DOCUMENT_ACCEPTED_TYPE_LABELS: ("PDF" | "DOCX" | "DOC" | "PNG" | "JPEG" | "TIFF")[];
/** Complete-time magic-byte verification over the bounded first range. The
 * container check intentionally remains shallow: ZIP only proves DOCX shape
 * here; structural OOXML validation happens inside the isolated pipeline. */
export declare function documentMediaTypeMatchesMagic(mediaType: string, prefix: Uint8Array): boolean;
export declare const DocumentMediaTypeSchema: z.ZodEnum<{
    "application/pdf": "application/pdf";
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
    "application/msword": "application/msword";
    "image/png": "image/png";
    "image/jpeg": "image/jpeg";
    "image/tiff": "image/tiff";
}>;
export type DocumentMediaType = z.infer<typeof DocumentMediaTypeSchema>;
export declare const DocumentOcrStateSchema: z.ZodEnum<{
    queued: "queued";
    running: "running";
    failed: "failed";
    done: "done";
    not_needed: "not_needed";
    waiting_capacity: "waiting_capacity";
    done_partial: "done_partial";
}>;
export type DocumentOcrState = z.infer<typeof DocumentOcrStateSchema>;
export declare const DocumentOcrPageOutcomeSchema: z.ZodEnum<{
    unavailable: "unavailable";
    text: "text";
    low_confidence: "low_confidence";
    blank: "blank";
    not_read: "not_read";
}>;
export type DocumentOcrPageOutcome = z.infer<typeof DocumentOcrPageOutcomeSchema>;
export declare const DocumentPreviewStateSchema: z.ZodEnum<{
    unavailable: "unavailable";
    not_needed: "not_needed";
    preparing: "preparing";
    ready: "ready";
}>;
export type DocumentPreviewState = z.infer<typeof DocumentPreviewStateSchema>;
export declare const DocumentContentSourceSchema: z.ZodEnum<{
    original: "original";
    ocr: "ocr";
    rendition: "rendition";
}>;
export type DocumentContentSource = z.infer<typeof DocumentContentSourceSchema>;
export declare const DocumentReasonCodeSchema: z.ZodEnum<{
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
}>;
export type DocumentReasonCode = z.infer<typeof DocumentReasonCodeSchema>;
export declare const DocumentVersionStatusSchema: z.ZodEnum<{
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
export type DocumentVersionStatus = z.infer<typeof DocumentVersionStatusSchema>;
export declare const DocumentStageSchema: z.ZodEnum<{
    scan: "scan";
    validate: "validate";
    convert: "convert";
    extract: "extract";
    chunk: "chunk";
}>;
export type DocumentStage = z.infer<typeof DocumentStageSchema>;
export declare const DOCUMENT_RETRIEVAL_SCOPES: readonly ["matter", "personal_library", "firm_library", "document"];
export declare const DocumentRetrievalScopeSchema: z.ZodEnum<{
    document: "document";
    matter: "matter";
    personal_library: "personal_library";
    firm_library: "firm_library";
}>;
export type DocumentRetrievalScope = z.infer<typeof DocumentRetrievalScopeSchema>;
export declare const DocumentUploadSessionCreateInputSchema: z.ZodObject<{
    folderId: z.ZodOptional<z.ZodUUID>;
    files: z.ZodArray<z.ZodObject<{
        fileId: z.ZodUUID;
        name: z.ZodString;
        mediaType: z.ZodEnum<{
            "application/pdf": "application/pdf";
            "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
            "application/msword": "application/msword";
            "image/png": "image/png";
            "image/jpeg": "image/jpeg";
            "image/tiff": "image/tiff";
        }>;
        sizeBytes: z.ZodNumber;
        sha256: z.ZodString;
        duplicateAction: z.ZodEnum<{
            keep_both: "keep_both";
            upload_as_new_version: "upload_as_new_version";
        }>;
        targetDocumentId: z.ZodOptional<z.ZodUUID>;
        relative_path: z.ZodOptional<z.ZodString>;
    }, z.core.$strict>>;
}, z.core.$strict>;
export type DocumentUploadSessionCreateInput = z.infer<typeof DocumentUploadSessionCreateInputSchema>;
export declare const DocumentUploadSessionFileStateSchema: z.ZodEnum<{
    completed: "completed";
    cancelled: "cancelled";
    pending: "pending";
    refused: "refused";
    uploaded: "uploaded";
    completing: "completing";
}>;
export declare const DocumentUploadSessionStateSchema: z.ZodEnum<{
    completed: "completed";
    cancelled: "cancelled";
    expired: "expired";
    open: "open";
}>;
export declare const DocumentUploadSessionFileSchema: z.ZodObject<{
    id: z.ZodUUID;
    name: z.ZodString;
    mediaType: z.ZodEnum<{
        "application/pdf": "application/pdf";
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
        "application/msword": "application/msword";
        "image/png": "image/png";
        "image/jpeg": "image/jpeg";
        "image/tiff": "image/tiff";
    }>;
    sizeBytes: z.ZodNumber;
    sha256: z.ZodString;
    state: z.ZodEnum<{
        completed: "completed";
        cancelled: "cancelled";
        pending: "pending";
        refused: "refused";
        uploaded: "uploaded";
        completing: "completing";
    }>;
    refusalReason: z.ZodNullable<z.ZodEnum<{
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
    targetDocumentId: z.ZodNullable<z.ZodUUID>;
    documentId: z.ZodNullable<z.ZodUUID>;
    documentVersionId: z.ZodNullable<z.ZodUUID>;
    relative_path: z.ZodOptional<z.ZodNullable<z.ZodString>>;
    uploadUrl: z.ZodOptional<z.ZodString>;
}, z.core.$strict>;
export type DocumentUploadSessionFile = z.infer<typeof DocumentUploadSessionFileSchema>;
export declare const DocumentUploadSessionSchema: z.ZodObject<{
    id: z.ZodUUID;
    projectId: z.ZodNullable<z.ZodUUID>;
    folderId: z.ZodOptional<z.ZodNullable<z.ZodUUID>>;
    libraryScope: z.ZodOptional<z.ZodNullable<z.ZodEnum<{
        personal: "personal";
        firm: "firm";
    }>>>;
    libraryKind: z.ZodOptional<z.ZodNullable<z.ZodEnum<{
        files: "files";
        templates: "templates";
    }>>>;
    libraryOwnerUserId: z.ZodOptional<z.ZodNullable<z.ZodUUID>>;
    state: z.ZodEnum<{
        completed: "completed";
        cancelled: "cancelled";
        expired: "expired";
        open: "open";
    }>;
    files: z.ZodArray<z.ZodObject<{
        id: z.ZodUUID;
        name: z.ZodString;
        mediaType: z.ZodEnum<{
            "application/pdf": "application/pdf";
            "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
            "application/msword": "application/msword";
            "image/png": "image/png";
            "image/jpeg": "image/jpeg";
            "image/tiff": "image/tiff";
        }>;
        sizeBytes: z.ZodNumber;
        sha256: z.ZodString;
        state: z.ZodEnum<{
            completed: "completed";
            cancelled: "cancelled";
            pending: "pending";
            refused: "refused";
            uploaded: "uploaded";
            completing: "completing";
        }>;
        refusalReason: z.ZodNullable<z.ZodEnum<{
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
        targetDocumentId: z.ZodNullable<z.ZodUUID>;
        documentId: z.ZodNullable<z.ZodUUID>;
        documentVersionId: z.ZodNullable<z.ZodUUID>;
        relative_path: z.ZodOptional<z.ZodNullable<z.ZodString>>;
        uploadUrl: z.ZodOptional<z.ZodString>;
    }, z.core.$strict>>;
    expiresAt: z.ZodISODateTime;
    createdAt: z.ZodISODateTime;
    updatedAt: z.ZodISODateTime;
}, z.core.$strict>;
export type DocumentUploadSession = z.infer<typeof DocumentUploadSessionSchema>;
export declare const DocumentVersionSummarySchema: z.ZodObject<{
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
}, z.core.$strict>;
export type DocumentVersionSummary = z.infer<typeof DocumentVersionSummarySchema>;
export declare const DocumentSummarySchema: z.ZodObject<{
    id: z.ZodUUID;
    projectId: z.ZodUUID;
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
}, z.core.$strict>;
export type DocumentSummary = z.infer<typeof DocumentSummarySchema>;
export declare const DocumentDetailSchema: z.ZodObject<{
    id: z.ZodUUID;
    projectId: z.ZodUUID;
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
}, z.core.$strict>;
export type DocumentDetail = z.infer<typeof DocumentDetailSchema>;
export declare const DocumentListQuerySchema: z.ZodObject<{
    query: z.ZodOptional<z.ZodString>;
    sort: z.ZodDefault<z.ZodOptional<z.ZodEnum<{
        name: "name";
        uploaded: "uploaded";
    }>>>;
    cursor: z.ZodOptional<z.ZodString>;
    limit: z.ZodOptional<z.ZodNumber>;
}, z.core.$strict>;
export type DocumentListQuery = z.infer<typeof DocumentListQuerySchema>;
export declare const DocumentPageSchema: z.ZodObject<{
    items: z.ZodArray<z.ZodObject<{
        id: z.ZodUUID;
        projectId: z.ZodUUID;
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
export type DocumentPage = z.infer<typeof DocumentPageSchema>;
export declare const DocumentVersionPageSchema: z.ZodObject<{
    items: z.ZodArray<z.ZodObject<{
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
    pageInfo: z.ZodObject<{
        nextCursor: z.ZodNullable<z.ZodString>;
    }, z.core.$strict>;
}, z.core.$strict>;
export type DocumentVersionPage = z.infer<typeof DocumentVersionPageSchema>;
export declare const DocumentRenameInputSchema: z.ZodObject<{
    displayName: z.ZodString;
}, z.core.$strict>;
export type DocumentRenameInput = z.infer<typeof DocumentRenameInputSchema>;
export declare const DocumentRetryInputSchema: z.ZodObject<{
    versionId: z.ZodOptional<z.ZodUUID>;
}, z.core.$strict>;
export type DocumentRetryInput = z.infer<typeof DocumentRetryInputSchema>;
export declare const DocumentOcrRetryInputSchema: z.ZodObject<{}, z.core.$strict>;
export type DocumentOcrRetryInput = z.infer<typeof DocumentOcrRetryInputSchema>;
export declare const DocumentPreviewRetryInputSchema: z.ZodObject<{}, z.core.$strict>;
export type DocumentPreviewRetryInput = z.infer<typeof DocumentPreviewRetryInputSchema>;
