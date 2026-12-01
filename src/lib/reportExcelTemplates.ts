import * as XLSX from 'xlsx';

/**
 * Performs lightweight structural validation for consultant/client workbooks.
 * The official predefined workbooks are stored unchanged in public/report-excel-templates.
 */
export function validateExcelWorkbook(buffer: Buffer): void {
  if (buffer.length < 100 || buffer.length > 15 * 1024 * 1024) {
    throw new Error('Excel file must be between 100 bytes and 15 MB.');
  }

  let workbook: XLSX.WorkBook;
  try {
    workbook = XLSX.read(buffer, { type: 'buffer' });
  } catch {
    throw new Error('The uploaded file is not a readable Excel workbook. Please upload a valid .xlsx or .xls file.');
  }

  if (!workbook.SheetNames.length) {
    throw new Error('The uploaded workbook has no worksheets.');
  }

  const hasContent = workbook.SheetNames.some((sheetName) => {
    const sheet = workbook.Sheets[sheetName];
    const rows = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, blankrows: false });
    return rows.some((row) => Array.isArray(row) && row.some((cell) => String(cell ?? '').trim().length > 0));
  });

  if (!hasContent) {
    throw new Error('The uploaded workbook is empty.');
  }
}
