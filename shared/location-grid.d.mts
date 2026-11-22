export const areaSize: number;
export const latitudeCells: number;
export const longitudeCells: number;
export type Area = {latCell: number; lonCell: number};
export function approximateArea(latitude: number, longitude: number): Area;
