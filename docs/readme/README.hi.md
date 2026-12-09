# Comet

<p align="center">
  <a hreflang="zh-CN" href="../../README-zh.md">简体中文</a> ·
  <a hreflang="en" href="../../README.md">English</a> ·
  <a hreflang="fr" href="README.fr.md">Français</a> ·
  <a hreflang="de" href="README.de.md">Deutsch</a> ·
  <a hreflang="hi" href="README.hi.md">हिन्दी</a> ·
  <a hreflang="id" href="README.id.md">Bahasa Indonesia</a> ·
  <a hreflang="it" href="README.it.md">Italiano</a> ·
  <a hreflang="ja" href="README.ja.md">日本語</a> ·
  <a hreflang="ko" href="README.ko.md">한국어</a> ·
  <a hreflang="pt-BR" href="README.pt-BR.md">Português (Brasil)</a> ·
  <a hreflang="es-419" href="README.es-419.md">Español (Latinoamérica)</a> ·
  <a hreflang="es-ES" href="README.es-ES.md">Español (España)</a>
</p>

Comet कोडिंग एजेंटों को आवश्यकताओं को सत्यापित परिवर्तनों में बदलने और दोहराए जाने योग्य कार्यों को पुन: प्रयोज्य कौशल के रूप में पैकेज करने में मदद करता है। प्रोजेक्ट कॉन्फ़िगरेशन, परिवर्तन दस्तावेज़ और सत्यापन साक्ष्य आपको सत्रों में काम फिर से शुरू करने देते हैं।

## आप क्या कर सकते हैं

- जब मॉडल किसी परिवर्तन को लागू करने और सत्यापित करने का तरीका चुन सके तो Native का उपयोग करें।
- जब आप स्पष्ट डिज़ाइन, कार्यान्वयन और सत्यापन चरण चाहते हैं तो Classic का उपयोग करें।
- अनेक एजेंटों पर निर्भर कार्यों को समन्वित करने और उनके परिणामों को एकीकृत करने के लिए Supervisor Change का उपयोग करें।
- वर्कफ़्लो को पुन: प्रयोज्य कौशल अनुप्रयोग में बदलने के लिए `/comet-any` का उपयोग करें। वास्तविक कार्यों पर कौशल का मूल्यांकन करने के लिए `comet eval` का उपयोग करें।
- परिवर्तनों और सत्यापन साक्ष्यों का निरीक्षण करने, प्रोजेक्ट सेटिंग्स समायोजित करने और व्यक्तिगत मेमोरी और प्रोजेक्ट ज्ञान प्रबंधित करने के लिए Comet Dashboard खोलें।

## स्थापना

आपको Node.js ≥22.16 (22.x) / ≥24, npm/npx, और Git की आवश्यकता है।

```bash
npm install -g @rpamis/comet
```

## त्वरित शुरुआत

इन कमांड को उस प्रोजेक्ट से चलाएँ जहाँ आप धूमकेतु का उपयोग करना चाहते हैं।

```bash
cd your-project
comet init
```

फिर अपने कोडिंग एजेंट में `/comet` चलाएँ। इंटरैक्टिव सेटअप में Native, Classic या दोनों चुन सकते हैं। Classic चुनने के लिए `comet init --workflow classic` और दोनों वर्कफ़्लो इंस्टॉल करने के लिए `comet init --workflow both` चलाएँ।

## डैशबोर्ड खोलें

इस कमांड को प्रोजेक्ट में चलाएँ। आप उपस्थिति के अंतर्गत सेटिंग्स में इंटरफ़ेस भाषा चुन सकते हैं।

```bash
comet dashboard
```

## दस्तावेज़ीकरण

- [दस्तावेज़ीकरण साइट (अंग्रेजी और सरलीकृत चीनी)](https://docs.comet.rpamis.com/en/quickstart)
- [योगदान दे रहे हैं](../../CONTRIBUTING.md)
- [GitHub पर समस्याओं की रिपोर्ट करें या सुविधाओं का सुझाव दें।](https://github.com/rpamis/comet/issues)

Comet, [MIT](../../LICENSE) के अंतर्गत उपलब्ध है।
