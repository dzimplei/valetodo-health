"""Build and sign the Salus Photos Shortcut with Apple's macOS CLI."""

import argparse
from pathlib import Path
import plistlib
import subprocess
import tempfile
import uuid


ORIGIN = "https://salus.dzimplei.com"
MEDICAL_RECEIPT = (
    r"(?is)\A(?=.*(?:\b(?:receipt|invoice|paid|payment|amount|total|balance|eur|"
    r"transaction|facture|quittung|betrag|gesamt|bezahlt)\b|€))"
    r"(?=.*\b(?:health\s?care|medical|clinic|consultation|dent(?:al|ist|istry)|"
    r"doctor|physician|hospital|physio\w*|podiatr\w*|orthodont\w*|osteopath\w*|"
    r"pharmac\w*|chemist|prescription|optician|optometr\w*|radiolog\w*|"
    r"ultrasound|mri|audiolog\w*|gp|hse|med\s?2|vhi|laya|"
    r"arzt\w*|zahnarzt\w*|apotheke\w*|krankenhaus|klinik)\b).+"
)


def identifier(label):
    return str(uuid.uuid5(uuid.NAMESPACE_URL, f"{ORIGIN}/shortcuts/photos/{label}")).upper()


def reference(label, name):
    return {"Type": "ActionOutput", "OutputUUID": identifier(label), "OutputName": name}


def attachment(ref):
    return {"Value": ref, "WFSerializationType": "WFTextTokenAttachment"}


def text_token(prefix, ref):
    return {
        "Value": {"string": prefix + "\ufffc", "attachmentsByRange": {f"{{{len(prefix)}, 1}}": ref}},
        "WFSerializationType": "WFTextTokenString",
    }


def action(name, params=None, output=None):
    values = params or {}
    if output:
        values = {**values, "UUID": identifier(output)}
    return {"WFWorkflowActionIdentifier": "is.workflow.actions." + name, "WFWorkflowActionParameters": values}


def group(name, label, mode, **params):
    return action(name, {"GroupingIdentifier": identifier(label), "WFControlFlowMode": mode, **params})


def condition(label, ref, comparison, **parameters):
    return group("conditional", label, 0, WFCondition=comparison,
                 WFInput={"Type": "Variable", "Variable": attachment(ref)}, **parameters)


def shortcut():
    token = reference("token", "Text")
    recent = reference("recent", "Latest Photos")
    photo = {"Type": "Variable", "VariableName": "Repeat Item"}
    ocr = reference("ocr", "Text from Image")
    matches = reference("match", "Matches")
    resized = reference("resized", "Resized Image")
    jpeg = reference("jpeg", "Converted Image")
    digest = reference("digest", "Hash")
    check = reference("check", "Contents of URL")
    decision = reference("decision", "Dictionary Value")
    headers = {
        "Value": {"WFDictionaryFieldValueItems": [
            {"WFItemType": 0, "WFKey": {"Value": {"string": "Authorization", "attachmentsByRange": {}},
                                        "WFSerializationType": "WFTextTokenString"},
             "WFValue": text_token("Bearer ", token)},
        ]},
        "WFSerializationType": "WFDictionaryFieldValue",
    }
    actions = [
        action("gettext", {"WFTextActionText": ""}, "token"),
        action("getlastphoto", {"WFGetLatestPhotoCount": 40, "WFGetLatestPhotosActionIncludeScreenshots": True}, "recent"),
        group("repeat.each", "photos", 0, WFInput=attachment(recent)),
        action("extracttextfromimage", {"WFImage": attachment(photo)}, "ocr"),
        action("text.match", {"WFInput": attachment(ocr), "WFMatchTextPattern": MEDICAL_RECEIPT,
                              "WFMatchTextCaseSensitive": False}, "match"),
        condition("medical", matches, 100),
        action("image.resize", {"WFImage": attachment(photo), "WFImageResizeKey": "Longest Edge",
                                "WFImageResizeLength": "2200"}, "resized"),
        action("image.convert", {"WFInput": attachment(resized), "WFImageFormat": "JPEG",
                                 "WFImageCompressionQuality": 0.85, "WFImagePreserveMetadata": False}, "jpeg"),
        action("hash", {"WFInput": attachment(jpeg), "WFHashType": "SHA256"}, "digest"),
        action("downloadurl", {"WFURL": text_token(ORIGIN + "/inbox/photos/check?sha256=", digest),
                               "WFHTTPMethod": "GET", "ShowHeaders": True, "WFHTTPHeaders": headers}, "check"),
        action("getvalueforkey", {"WFInput": attachment(check), "WFGetDictionaryValueType": "Value",
                                  "WFDictionaryKey": "action"}, "decision"),
        condition("unseen", decision, 4, WFConditionalActionString="upload"),
        action("downloadurl", {"WFURL": ORIGIN + "/inbox/photos/receipt", "WFHTTPMethod": "POST",
                               "WFHTTPBodyType": "File", "WFRequestVariable": attachment(jpeg),
                               "ShowHeaders": True, "WFHTTPHeaders": headers}),
        group("conditional", "unseen", 2),
        group("conditional", "medical", 2),
        group("repeat.each", "photos", 2),
    ]
    return {
        "WFWorkflowName": "Salus Photos",
        "WFWorkflowClientVersion": "2038.0.2",
        "WFWorkflowMinimumClientVersion": 900,
        "WFWorkflowMinimumClientVersionString": "900",
        "WFWorkflowIcon": {"WFWorkflowIconGlyphNumber": 59511, "WFWorkflowIconStartColor": 463140863},
        "WFWorkflowHasShortcutInputVariables": False,
        "WFWorkflowInputContentItemClasses": [],
        "WFWorkflowTypes": [],
        "WFWorkflowImportQuestions": [{
            "Category": "Parameter", "ActionIndex": 0, "ParameterKey": "WFTextActionText",
            "Text": "Paste your Apple Photos token from Salus Connections",
        }],
        "WFWorkflowActions": actions,
    }


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--unsigned", type=Path, help="Write the unsigned binary plist for inspection")
    options = cli.parse_args()
    unsigned = plistlib.dumps(shortcut(), fmt=plistlib.FMT_BINARY)
    if options.unsigned:
        options.unsigned.write_bytes(unsigned)
    else:
        output = Path(__file__).resolve().parent.parent / "public/shortcuts/salus-photos.shortcut"
        output.parent.mkdir(parents=True, exist_ok=True)
        with tempfile.TemporaryDirectory() as temporary:
            source = Path(temporary) / "Salus Photos.shortcut"
            source.write_bytes(unsigned)
            subprocess.run(["/usr/bin/shortcuts", "sign", "--mode", "anyone", "--input", source, "--output", output], check=True)
