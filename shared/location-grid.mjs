export const areaSize = 0.25;
export const latitudeCells = 180 / areaSize;
export const longitudeCells = 360 / areaSize;

export function approximateArea(latitude, longitude) {
  if (!Number.isFinite(latitude) || Math.abs(latitude) > 90 ||
      !Number.isFinite(longitude) || Math.abs(longitude) > 180) {
    throw new RangeError('The device did not provide a usable location.');
  }
  return {
    latCell: Math.min(latitudeCells - 1, Math.floor((latitude + 90) / areaSize)),
    lonCell: Math.min(longitudeCells - 1, Math.floor((longitude + 180) / areaSize)),
  };
}
