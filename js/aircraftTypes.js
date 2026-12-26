// Readable names for the ICAO type codes commonly seen over Hungary. The
// live feed only carries the code ("A20N"); anything not listed here is
// shown as the bare code.
const AIRCRAFT_NAMES = {
  A19N: "Airbus A319neo", A20N: "Airbus A320neo", A21N: "Airbus A321neo",
  A318: "Airbus A318", A319: "Airbus A319", A320: "Airbus A320", A321: "Airbus A321",
  A306: "Airbus A300", A310: "Airbus A310",
  A332: "Airbus A330-200", A333: "Airbus A330-300", A338: "Airbus A330-800neo", A339: "Airbus A330-900neo",
  A343: "Airbus A340-300", A346: "Airbus A340-600",
  A359: "Airbus A350-900", A35K: "Airbus A350-1000", A388: "Airbus A380",
  A400: "Airbus A400M", BCS1: "Airbus A220-100", BCS3: "Airbus A220-300",
  B733: "Boeing 737-300", B734: "Boeing 737-400", B735: "Boeing 737-500", B736: "Boeing 737-600",
  B737: "Boeing 737-700", B738: "Boeing 737-800", B739: "Boeing 737-900",
  B37M: "Boeing 737 MAX 7", B38M: "Boeing 737 MAX 8", B39M: "Boeing 737 MAX 9",
  B744: "Boeing 747-400", B748: "Boeing 747-8", B752: "Boeing 757-200", B753: "Boeing 757-300",
  B762: "Boeing 767-200", B763: "Boeing 767-300", B764: "Boeing 767-400",
  B772: "Boeing 777-200", B77L: "Boeing 777-200LR", B773: "Boeing 777-300", B77W: "Boeing 777-300ER",
  B788: "Boeing 787-8", B789: "Boeing 787-9", B78X: "Boeing 787-10", C17: "Boeing C-17",
  E170: "Embraer E170", E75L: "Embraer E175", E75S: "Embraer E175", E190: "Embraer E190", E195: "Embraer E195",
  E290: "Embraer E190-E2", E295: "Embraer E195-E2",
  AT45: "ATR 42", AT46: "ATR 42", AT72: "ATR 72", AT75: "ATR 72", AT76: "ATR 72", DH8D: "Dash 8 Q400",
  CRJ7: "Bombardier CRJ700", CRJ9: "Bombardier CRJ900", CRJX: "Bombardier CRJ1000",
  C130: "C-130 Hercules", C30J: "C-130J Hercules",
  C172: "Cessna 172", C152: "Cessna 152", C182: "Cessna 182", PC12: "Pilatus PC-12",
};

export function aircraftName(typeCode) {
  return AIRCRAFT_NAMES[typeCode] || typeCode || null;
}
