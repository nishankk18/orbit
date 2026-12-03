import { describe, expect, it, vi } from 'vitest';

vi.mock('../../lib/supabase', () => ({ supabase: {}, db: {} }));

const { fileKind, formatBytes, pastedFileName, pasteIsFiles } = await import('./Attachments');

describe('formatBytes', () => {
  it('reads sizes the way people say them', () => {
    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes(1023)).toBe('1023 B');
    expect(formatBytes(1024)).toBe('1 KB');
    expect(formatBytes(1536)).toBe('1.5 KB');
    expect(formatBytes(20 * 1024)).toBe('20 KB');
    expect(formatBytes(5.25 * 1024 * 1024)).toBe('5.3 MB');
    expect(formatBytes(50 * 1024 * 1024)).toBe('50 MB');
    expect(formatBytes(3 * 1024 ** 3)).toBe('3 GB');
    expect(formatBytes(-1)).toBe('');
  });
});

describe('fileKind', () => {
  it('knows images by type or extension', () => {
    expect(fileKind('image/png', 'a.png')).toBe('image');
    expect(fileKind('application/octet-stream', 'photo.JPG')).toBe('image');
    expect(fileKind('image/svg+xml', 'logo.svg')).toBe('image');
  });

  it('does not preview images browsers cannot show', () => {
    expect(fileKind('image/heic', 'IMG_0001.heic')).toBe('other');
  });

  it('sorts common documents', () => {
    expect(fileKind('application/pdf', 'spec.pdf')).toBe('pdf');
    expect(fileKind('text/csv', 'export.csv')).toBe('sheet');
    expect(fileKind('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'q3.xlsx')).toBe('sheet');
    expect(fileKind('application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'brief.docx')).toBe('doc');
    expect(fileKind('application/zip', 'build.zip')).toBe('archive');
    expect(fileKind('application/json', 'data.json')).toBe('code');
    expect(fileKind('video/mp4', 'demo.mp4')).toBe('video');
    expect(fileKind('audio/mpeg', 'call.mp3')).toBe('audio');
    expect(fileKind('', 'mystery')).toBe('other');
  });
});

describe('pastedFileName', () => {
  // 14:03:09 in New York, 18:03:09 UTC.
  const at = new Date('2026-10-08T18:03:09Z');

  it('names clipboard images by when they were pasted, in the person’s zone', () => {
    expect(pastedFileName({ name: 'image.png', type: 'image/png' }, 'America/New_York', at)).toBe('Pasted image 2026-10-08 14.03.09.png');
    expect(pastedFileName({ name: '', type: 'image/jpeg' }, 'UTC', at)).toBe('Pasted image 2026-10-08 18.03.09.jpg');
    expect(pastedFileName({ name: 'image.png', type: 'image/png' }, 'Asia/Tokyo', at)).toBe('Pasted image 2026-10-09 03.03.09.png');
  });

  it('keeps a real file name', () => {
    expect(pastedFileName({ name: 'Screenshot 2026-10-08.png', type: 'image/png' }, 'UTC', at)).toBe('Screenshot 2026-10-08.png');
  });
});

describe('pasteIsFiles', () => {
  it('takes any files pasted outside a text field', () => {
    expect(pasteIsFiles(['Files'], false)).toBe(true);
    expect(pasteIsFiles(['Files', 'text/plain'], false)).toBe(true);
  });

  it('takes a screenshot or copied image pasted into a text field', () => {
    expect(pasteIsFiles(['Files'], true)).toBe(true);
    expect(pasteIsFiles(['text/html', 'Files'], true)).toBe(true);
  });

  it('leaves text with a picture of it (Word, spreadsheets) to the text field', () => {
    expect(pasteIsFiles(['text/plain', 'text/html', 'Files'], true)).toBe(false);
  });

  it('ignores pastes without files', () => {
    expect(pasteIsFiles(['text/plain'], false)).toBe(false);
    expect(pasteIsFiles([], true)).toBe(false);
  });
});
