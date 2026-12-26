// Airline names by ICAO callsign prefix, for the carriers commonly seen
// over Hungary. Lets the plane list and search show airlines without one
// lookup request per aircraft; anything missing falls back to adsbdb.com
// when a plane is selected or enters the zone.
const AIRLINE_NAMES = {
  AEE: "Aegean Airlines", AFR: "Air France", AHY: "Azerbaijan Airlines", AIC: "Air India", AIZ: "Arkia",
  ASL: "Air Serbia", AUA: "Austrian Airlines", BAW: "British Airways", BBG: "Bluebird Airways",
  BCS: "DHL (EAT Leipzig)", BEL: "Brussels Airlines", BLX: "TUIfly Nordic", BTI: "airBaltic",
  CAI: "Corendon Airlines", CCA: "Air China", CES: "China Eastern", CFG: "Condor", CKS: "Kalitta Air",
  CLX: "Cargolux", CND: "Corendon Dutch Airlines", CSN: "China Southern", CTN: "Croatia Airlines",
  CXI: "Corendon Airlines Europe", DHK: "DHL Air UK", DLH: "Lufthansa", EIN: "Aer Lingus",
  EJU: "easyJet Europe", ELY: "El Al", ENT: "Enter Air", ETD: "Etihad Airways", ETH: "Ethiopian Airlines",
  EWG: "Eurowings", EXS: "Jet2", EZS: "easyJet Switzerland", EZY: "easyJet", FDB: "flydubai", FDX: "FedEx",
  FIN: "Finnair", GFA: "Gulf Air", HVN: "Vietnam Airlines", IBE: "Iberia", IBS: "Iberia Express",
  ISR: "Israir", ITY: "ITA Airways", JAF: "TUI fly Belgium", KAC: "Kuwait Airways", KLM: "KLM",
  KZR: "Air Astana", LDA: "Lauda Europe", LOT: "LOT Polish Airlines", LZB: "Bulgaria Air", MAY: "Malta Air",
  MEA: "Middle East Airlines", MSC: "Air Cairo", MSR: "EgyptAir", NJE: "NetJets", NOZ: "Norwegian",
  NSZ: "Norwegian Air Sweden", PGT: "Pegasus Airlines", QTR: "Qatar Airways", RJA: "Royal Jordanian",
  ROT: "TAROM", RUK: "Ryanair UK", RYR: "Ryanair", RYS: "Buzz", SAS: "SAS", SIA: "Singapore Airlines",
  SVA: "Saudia", SWR: "Swiss", SXS: "SunExpress", TAP: "TAP Air Portugal", TFL: "TUI fly Netherlands",
  THA: "Thai Airways", THY: "Turkish Airlines", TKJ: "AJet", TOM: "TUI Airways", TRA: "Transavia",
  TUI: "TUIfly", TVF: "Transavia France", UAE: "Emirates", UPS: "UPS", UZB: "Uzbekistan Airways",
  VJC: "VietJet Air", VLG: "Vueling", WMT: "Wizz Air Malta", WUK: "Wizz Air UK", WZZ: "Wizz Air",
};

/** ICAO airline prefix of an airline callsign ("WMT8603" -> "WMT"), or null for registrations etc. */
export function airlinePrefix(callsign) {
  const match = /^([A-Z]{3})\d/.exec((callsign || "").trim());
  return match ? match[1] : null;
}

export function knownAirlineName(callsign) {
  return AIRLINE_NAMES[airlinePrefix(callsign)] || null;
}
