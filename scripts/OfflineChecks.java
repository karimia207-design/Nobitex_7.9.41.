package ir.nobitex.scanner.plugins;

import java.io.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.security.MessageDigest;
import java.util.Arrays;

/** Offline checks using the same helpers copied into the Android project. No credentials or HTTP. */
public final class OfflineChecks {
    interface Action { void run() throws Exception; }
    static void check(boolean ok) { if(!ok)throw new AssertionError(); }
    static void invalid(Action a) throws Exception {
        try { a.run(); } catch (IOException | IllegalArgumentException expected) { return; }
        throw new AssertionError("invalid input accepted");
    }
    public static void main(String[] args) throws Exception {
        for(String side:new String[]{"buy","sell"}){
            SpotTicket order=new SpotTicket(side,"uni","0.1250","7.04");
            check(order.total.equals("0.88") && order.amount.equals("0.125"));
            check(order.body.contains("\"type\":\""+side+"\"") && order.body.contains("\"execution\":\"limit\"") && order.body.contains("\"dstCurrency\":\"usdt\""));
            check(order.id.matches("nb[a-f0-9]{22}") && order.body.contains(order.id) && order.summary().contains(order.id) && !order.expired());
        }
        for(String n:new String[]{"0","-1",".1","1e3","01","1.0000000000000","NaN","","1,5"}){
            invalid(()->new SpotTicket("buy","uni",n,"1"));
            invalid(()->new SpotTicket("sell","uni","1",n));
        }
        invalid(()->new SpotTicket("market","uni","1","1"));
        for(String asset:new String[]{"usdt","uniusdt","rls","irt","X","","a/b"})invalid(()->new SpotTicket("sell",asset,"1","1"));
        File dir=Files.createTempDirectory("nb-offline").toFile();
        try {
            invalid(()->new ReportSpool(dir,"../bad.json",1));
            invalid(()->new ReportSpool(dir,"a.json",0));
            invalid(()->new ReportSpool(dir,"a.csv",33554433));
            String part="نمونهٔ گزارش 🔎\n".repeat(3000);
            byte[] bytes=part.repeat(80).getBytes(StandardCharsets.UTF_8);
            ReportSpool spool=new ReportSpool(dir,"nobitex-v7.9.30-diagnostics.json",bytes.length);
            invalid(()->spool.append(1,part)); invalid(()->spool.append(0,"x".repeat(65537)));
            for(int i=0;i<80;i++)spool.append(i,part);
            invalid(()->spool.append(80,"x"));
            ByteArrayOutputStream dest=new ByteArrayOutputStream();
            byte[] digest;
            try(InputStream in=new FileInputStream(spool.file)){digest=spool.transfer(in,dest);}
            check(Arrays.equals(dest.toByteArray(),bytes));
            check(MessageDigest.isEqual(digest,spool.transfer(new ByteArrayInputStream(bytes),null)));
            bytes[20]^=1;
            check(!MessageDigest.isEqual(digest,spool.transfer(new ByteArrayInputStream(bytes),null)));
            invalid(()->spool.transfer(new ByteArrayInputStream(bytes,0,bytes.length-1),null));
            invalid(()->spool.transfer(InputStream.nullInputStream(),null));
            System.out.println("Offline SpotTicket + ReportSpool checks passed: "+bytes.length+" bytes");
        }finally{ for(File file:dir.listFiles())file.delete();dir.delete(); }
    }
}
