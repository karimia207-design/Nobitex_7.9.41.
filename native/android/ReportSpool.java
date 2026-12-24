package ir.nobitex.scanner.plugins;

import java.io.*;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.UUID;

/** One bounded, app-private staging file per export. No JS-controlled path. */
final class ReportSpool {
    final File file;
    final String ticket, filename;
    final int size;
    private int index;

    ReportSpool(File dir, String name, int expected) throws IOException {
        if (!name.matches("[A-Za-z0-9][A-Za-z0-9._-]{0,95}\\.(json|csv)") || expected < 1 || expected > 32*1024*1024)
            throw new IOException("Invalid report");
        ticket = UUID.randomUUID().toString();
        filename = name;
        size = expected;
        File[] old = dir.listFiles((d,n) -> n.startsWith("nb-report-") && n.endsWith(".tmp"));
        if (old != null) for (File f : old) if (System.currentTimeMillis()-f.lastModified()>86400000L) f.delete();
        file = File.createTempFile("nb-report-", ".tmp", dir);
    }
    void append(int part, String text) throws IOException {
        if (index != part || text.isEmpty() || text.length() > 65536 || !file.isFile()) throw new IOException("Invalid chunk");
        byte[] bytes = text.getBytes(StandardCharsets.UTF_8);
        if (file.length()+bytes.length > size) throw new IOException("Too large");
        try (OutputStream out = new FileOutputStream(file,true)) { out.write(bytes); }
        index++;
    }
    byte[] transfer(InputStream in, OutputStream out) throws Exception {
        if (in == null) throw new IOException("Cannot read file");
        MessageDigest digest = MessageDigest.getInstance("SHA-256");
        byte[] buf = new byte[32768];
        int count = 0;
        for (int n; (n=in.read(buf))!=-1;) {
            count += n;
            if (count>size) throw new IOException("Unexpected length");
            digest.update(buf,0,n);
            if (out!=null) out.write(buf,0,n);
        }
        if (count!=size) throw new IOException("Incomplete output");
        return digest.digest();
    }
}
