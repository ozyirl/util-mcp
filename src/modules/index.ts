import type { Module } from "./types";
import { xModule } from "./x";

/** Every tool group this server exposes. Add new modules here. */
export const modules: Module[] = [xModule];
