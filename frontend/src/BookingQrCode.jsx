import React from "react";
import qrcode from "qrcode-generator";

export default function BookingQrCode({ reference }) {
  const code = qrcode(0, "M");
  code.addData(reference);
  code.make();

  return <img className="booking-qr" src={code.createDataURL(6)}
    alt={"QR code for booking " + reference} />;
}
