export type MmwModule = {
  ccall: (
    ident: string,
    returnType: string | null,
    argTypes: string[],
    args: unknown[],
  ) => unknown;
  cwrap?: <T extends (...args: readonly never[]) => unknown>(
    ident: string,
    returnType: string | null,
    argTypes: string[],
  ) => T;
  HEAPF32: Float32Array;
  HEAPU8: Uint8Array;
  _malloc: (size: number) => number;
  _free: (ptr: number) => void;
};

export default function createMmwModule(options?: {
  locateFile?: (file: string) => string;
}): Promise<MmwModule>;