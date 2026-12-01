# Report-level Excel request workflow

## What was added

This is a separate workflow from the existing facility-level Excel dataset importer. The old facility-level `Import Excel / Templates` button and modal mount have been removed from the facility page, but the `ExcelImportModal` component and `/api/datasets/import-excel` API remain in the codebase unchanged for any existing callers.

The new feature is mounted on the consultant assessment page and the client portal assessment page. An assessment is already scoped to one facility, framework and financial year. Within that context, the consultant creates an Excel request and supplies a report title, request title and instructions.

### Predefined templates

- Predefined Excel Template 1: sends `public/report-excel-templates/REPORT_TEMPLATE_1.xlsx`.
- Predefined Excel Template 2: sends `public/report-excel-templates/REPORT_TEMPLATE_2.xlsx`.
- Custom: consultant uploads an `.xlsx` or `.xls` workbook.

The two predefined workbooks are temporary generic examples until the official HR-provided files are available. Either predefined workbook can be used with any supported framework/report; the report and assessment context are stored separately with the request.

### Workflow

1. Consultant opens the relevant framework and financial year assessment.
2. Consultant creates a report Excel request, chooses a predefined workbook or uploads a custom workbook, and sends it.
3. Client sees the request in the matching client portal assessment, downloads the consultant workbook, completes it and uploads the completed workbook.
4. Consultant receives a notification and can approve or reject/return the workbook.
5. A rejection requires a reason. The client sees the reason and can upload a corrected workbook.
6. Each consultant workbook and client submission is retained as a version. Approval locks the request against further submissions.

### Google Drive structure

New workflow files are uploaded through the existing `uploadBytesToComplianceVault` integration into:

`Company / Facility ID - Facility Name / Financial Year / Report Title / Excel`

The framework, year, facility and assessment ID are also stored on the request record. This feature does not change Drive Explorer, existing evidence ingestion, existing vault path construction, or the facility-level Excel import engine.

In production, the existing Google Drive service-account or OAuth upload configuration must be enabled. The existing local vault fallback is used in development when Drive API credentials are not configured.

## Files changed or added

### New files

- `src/models/ReportExcelRequest.ts`
- `src/lib/reportExcelTemplates.ts`
- `src/components/regulatory/ReportExcelRequests.tsx`
- `src/app/api/report-excel-requests/route.ts`
- `src/app/api/report-excel-requests/[id]/submission/route.ts`
- `src/app/api/report-excel-requests/[id]/review/route.ts`

### Existing files changed

- `src/app/assessments/[assessmentId]/page.tsx` — mounts the consultant-side report Excel workflow in the framework/year assessment.
- `src/app/portal/regulatory/[assessmentId]/page.tsx` — mounts the client-side workflow and allows the page to open for Excel requests even when a separate regulatory summary-sheet request has not been created.

## Validation and operational notes

- Workbook extension and 15 MB maximum size are checked.
- Workbooks are parsed server-side; empty or unreadable files are rejected.
- Predefined workbook bytes are read from the matching file in `public/report-excel-templates/`; client submissions are checked for a readable, non-empty workbook without imposing framework-specific headers.
- Only consultants can create/review requests; only clients authorized for the facility can submit.
- Only submitted workbooks can be reviewed.
- Rejection reason is mandatory (minimum 5 characters).
- Approval is terminal; resubmission after approval is blocked.
- Submission version updates use a conditional database update to avoid accepting two concurrent submissions against the same version.
- Notifications use the existing `Notification` model and existing regulatory notification types.

## Verification status

The changed TypeScript/TSX files passed a TypeScript transpilation/syntax check. A full Next.js build and live Google Drive round-trip test were not run because this ZIP does not include `node_modules`, database credentials or Google Drive credentials. Run the project build and test the complete consultant/client flow in your configured environment before deploying.


## Temporary predefined workbooks

Two temporary Excel workbooks are included in `public/report-excel-templates/`:

- `REPORT_TEMPLATE_1.xlsx`
- `REPORT_TEMPLATE_2.xlsx`

They are generic placeholder workbooks. Replace these files with the official HR-provided workbooks later, keeping the same filenames. The report request API reads the selected workbook from this folder and uploads its original bytes to the existing compliance vault under Company / Facility / Financial Year / Report / Excel.

The report-level request UI now offers Predefined Excel Template 1, Predefined Excel Template 2, or a consultant-uploaded custom workbook. Workbook validation checks that the uploaded file is a readable, non-empty Excel workbook; it does not impose RCO/PAT-specific columns on the generic templates.
